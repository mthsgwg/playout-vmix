import { estadoDesejado } from './estado-desejado';
import { Executor, Ocorrencia } from './executor';
import { linhaDoTempo } from './linha-do-tempo';
import { Fato, GradeDoDia, ItemGravado, TEMPOS_PADRAO } from './tipos';
import { gravado, grade, live, programaG, reserva, sinal } from './testes/fabricas';
import { GcFalso, VmixFalso, esvaziar, terminou } from './testes/portas-falsas';
import { h, hms } from './testes/tempo';

const T = TEMPOS_PADRAO;

const G = programaG();

/**
 * Executor novo com portas falsas. `aplicar(hora, inputsSemSinal?)` faz o que o Motor faz a cada tick: acerta o
 * relógio das portas, projeta a linha com os fatos até aqui, calcula o estado desejado e aplica. `fatos` junta os
 * iniciais e os devolvidos; com `realimentar: false` a linha só vê os iniciais (prova uma garantia do próprio
 * executor, sem a ajuda da linha recalculada). `gcsDaGrade` são os GCs que a grade pode pôr no ar (o `Motor`
 * os tira dos itens): só importa depois de `redefinir`. `filaDeCargas`: `carregar` e `descarregar` numa fila só,
 * como no adaptador real. `trocarGrade(nova)`: os `aplicar` seguintes projetam a grade nova (a edição da grade
 * armada, como o `Motor` faz).
 */
function montar(
  g: GradeDoDia,
  { iniciais = [] as Fato[], realimentar = true, gcsDaGrade = [] as string[], filaDeCargas = false } = {},
) {
  const vmix = new VmixFalso({ filaDeCargas });
  const gc = new GcFalso();
  const executor = new Executor({ vmix, gc }, T, gcsDaGrade);
  const fatos: Fato[] = [...iniciais];
  const ocorrencias: Ocorrencia[] = [];
  let atual = g;
  const trocarGrade = (nova: GradeDoDia) => {
    atual = nova;
  };
  const aplicar = async (hora: string, inputsSemSinal: string[] = []) => {
    const agora = h(hora);
    vmix.agora = agora;
    gc.agora = agora;
    const linha = linhaDoTempo(atual, realimentar ? fatos : iniciais, T);
    const desejado = estadoDesejado(atual, linha, agora, T, new Set(inputsSemSinal));
    const resultado = await executor.aplicar(desejado, agora);
    fatos.push(...resultado.fatos);
    ocorrencias.push(...resultado.ocorrencias);
    return resultado;
  };
  return { vmix, gc, executor, fatos, ocorrencias, aplicar, trocarGrade };
}

const noAr = (chamadas: string[]) => chamadas.filter((c) => c.includes(' noAr '));
const cargasDe = (chamadas: string[], chave: string) => chamadas.filter((c) => c.includes(` carregar ${chave} `));

/**
 * Relógio virtual para chamadas retidas (`gc.segurar()`): cada chamada leva 1 s. A cada segundo, toda chamada em
 * curso termina (de trás para frente, para a ordem das ocorrências não depender da ordem em que terminam). Devolve,
 * segundo a segundo, as chamadas que estavam em curso; o número de entradas é quanto `emAndamento` levou.
 */
async function emSegundos(gc: GcFalso, emAndamento: Promise<unknown>): Promise<string[]> {
  let fim = false;
  emAndamento.then(() => {
    fim = true;
  });
  const segundos: string[] = [];
  await esvaziar();
  while (!fim) {
    const emCurso = [...gc.retidas];
    if (emCurso.length === 0) throw new Error('aplicar parado sem chamada em curso');
    segundos.push(emCurso.map((r) => r.chamada).join(' | '));
    for (const retida of emCurso.reverse()) retida.resolver();
    await esvaziar();
  }
  return segundos;
}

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

  describe('gravado com inicioMs (corte do começo)', () => {
    const cortado = (extra: Partial<ItemGravado> = {}) =>
      gravado('A', 28, '10:00', { arquivo: { caminho: 'C:/videos/A.mp4', duracaoMs: 28 * 60_000, inicioMs: 10_000 }, ...extra });

    it('a entrada natural de um gravado com inicioMs 10_000 coloca na posição 10_000', async () => {
      const { vmix, aplicar } = montar(grade([cortado()]));
      await aplicar('09:58');
      await aplicar('10:00');
      expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr carregado:A:item corte pos:10000']);
    });

    it('a retomada de um gravado com inicioMs 10_000, 5 min depois do começo, coloca na posição 310_000', async () => {
      const { vmix, aplicar } = montar(grade([cortado()]));
      await aplicar('10:05');
      expect(noAr(vmix.chamadas)).toEqual(['10:05:00 noAr carregado:A:item corte pos:310000']);
    });

    it('a nova tentativa depois de um corte que falhou soma o inicioMs à posição do relógio', async () => {
      const { vmix, fatos, aplicar } = montar(grade([cortado(), gravado('B', 30, '11:00')]));
      await aplicar('09:58');
      vmix.falharNoAr('carregado:A:item');
      await aplicar('10:00');
      vmix.normalizarNoAr('carregado:A:item');
      await aplicar('10:00:01');
      expect(noAr(vmix.chamadas)).toEqual([
        '10:00:00 noAr carregado:A:item corte pos:10000',
        '10:00:00 noAr fixo:contingencia corte pos:0',
        '10:00:01 noAr carregado:A:item corte pos:11000',
      ]);
      expect(fatos).toEqual([]);
    });

    it('sem inicioMs, a entrada natural continua na posição 0', async () => {
      const { vmix, aplicar } = montar(grade([gravado('A', 28, '10:00')]));
      await aplicar('09:58');
      await aplicar('10:00');
      expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);
    });
  });

  it('retomada com menos de 30 s restantes vai para a contingência', async () => {
    const { vmix, aplicar } = montar(grade([gravado('G', 45, '12:00')]));
    await aplicar('12:44:40');
    await aplicar('12:44:41');
    expect(noAr(vmix.chamadas)).toEqual(['12:44:40 noAr fixo:contingencia corte pos:0']);
  });

  it('executor novo: antes da grade não envia fonte; depois da grade corta para a Rede Minas', async () => {
    const antes = montar(grade([gravado('A', 30, '10:00')]));
    await antes.aplicar('09:00');
    expect(noAr(antes.vmix.chamadas)).toEqual([]);

    const depois = montar(grade([gravado('A', 30, '10:00')]));
    await depois.aplicar('10:40');
    expect(noAr(depois.vmix.chamadas)).toEqual(['10:40:00 noAr fixo:redeMinas corte pos:0']);
  });

  it('ao sair do último item corta para a Rede Minas', async () => {
    const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
    await aplicar('10:00');
    await aplicar('10:30');
    expect(vmix.chamadas).toContain('10:30:00 noAr fixo:redeMinas corte pos:0');
  });

  it('reinício no último item com a carga falhando corta para a Rede Minas', async () => {
    const { vmix, fatos, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
    vmix.falharCarregar('C:/videos/A.mp4');
    await aplicar('10:20');
    await aplicar('10:20:01');
    expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', caminho: 'C:/videos/A.mp4', em: h('10:20') }]);
    expect(noAr(vmix.chamadas)).toEqual(['10:20:01 noAr fixo:redeMinas corte pos:0']);
  });

  it('falha ao carregar vira um fato só (foco de revisão 4)', async () => {
    // Sem realimentar: a linha continua pedindo A, então quem não repete é o executor. A pré-carga não é esperada: a
    // falha vira fato no tick seguinte, com a hora dele.
    const { vmix, fatos, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
    vmix.falharCarregar('C:/videos/A.mp4');
    await aplicar('09:58');
    await aplicar('09:58:01');
    await aplicar('09:58:02');
    expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', caminho: 'C:/videos/A.mp4', em: h('09:58:01') }]);
    expect(vmix.chamadas.filter((c) => c.includes(' carregar '))).toEqual(['09:58:00 carregar A:item C:/videos/A.mp4']);
  });

  it('reserva que falha ao carregar vira fato com alvo reserva', async () => {
    const { vmix, fatos, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('RB', 40) })]));
    vmix.falharCarregar('C:/videos/RB.mp4');
    await aplicar('10:03'); // pré-carga: a falha vira fato no tick seguinte
    await aplicar('10:03:01');
    expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'L', alvo: 'reserva', caminho: 'C:/videos/RB.mp4', em: h('10:03:01') }]);
  });

  it('contingência que falha vai para a tela de segurança', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]));
    vmix.falharNoAr('fixo:contingencia');
    await aplicar('10:00');
    await aplicar('10:30');
    expect(vmix.chamadas).toContain('10:30:00 noAr fixo:telaSeguranca corte pos:0');
    expect(ocorrencias).toEqual([{ tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: true, em: h('10:30') }]);

    // A contingência pedida conta como aplicada (a tela está no ar): o tick seguinte não tenta de novo.
    const antes = vmix.chamadas.length;
    await aplicar('10:30:01');
    expect(vmix.chamadas.slice(antes)).toEqual([]);
    expect(ocorrencias).toHaveLength(1);
  });

  it('contingência e tela que falham: nada conta como aplicado e tudo é tentado de novo no tick seguinte (C1)', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]));
    await aplicar('10:00');
    vmix.falharNoAr('fixo:contingencia');
    vmix.falharNoAr('fixo:telaSeguranca');
    await aplicar('10:30');
    await aplicar('10:30:01');
    vmix.normalizarNoAr('fixo:contingencia');
    vmix.normalizarNoAr('fixo:telaSeguranca');
    await aplicar('10:30:02');
    await aplicar('10:30:03');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:30:00 noAr fixo:contingencia corte pos:0',
      '10:30:00 noAr fixo:telaSeguranca corte pos:0',
      '10:30:01 noAr fixo:contingencia corte pos:0',
      '10:30:01 noAr fixo:telaSeguranca corte pos:0',
      '10:30:02 noAr fixo:contingencia corte pos:0',
    ]);
    // Uma ocorrência por sequência de falhas, dizendo que nem a tela entrou.
    expect(ocorrencias).toEqual([{ tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: false, em: h('10:30') }]);
  });

  it('a mesma fonte fixa falhando numa sequência nova (depois de outra fonte entrar) volta a gerar ocorrência', async () => {
    const { vmix, ocorrencias, aplicar } = montar(
      grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00'), gravado('C', 30, '12:00')]),
    );
    vmix.falharNoAr('fixo:contingencia');
    for (const hora of ['10:00', '10:30', '10:30:01', '11:00', '11:30']) await aplicar(hora);
    expect(ocorrencias).toEqual([
      { tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: true, em: h('10:30') },
      { tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: true, em: h('11:30') },
    ]);
  });

  it('live, contingência e tela que falham: tudo tentado de novo a cada tick, ocorrência uma vez (C1)', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
      iniciais: [sinal('SRT-1', true, '09:59')],
    });
    vmix.falharNoAr('srt:SRT-1');
    vmix.falharNoAr('fixo:contingencia');
    vmix.falharNoAr('fixo:telaSeguranca');
    await aplicar('10:00');
    await aplicar('10:00:01');
    vmix.normalizarNoAr('fixo:contingencia');
    await aplicar('10:00:02');
    await aplicar('10:00:03');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr srt:SRT-1 corte pos:0',
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:00:00 noAr fixo:telaSeguranca corte pos:0',
      '10:00:01 noAr srt:SRT-1 corte pos:0',
      '10:00:01 noAr fixo:contingencia corte pos:0',
      '10:00:01 noAr fixo:telaSeguranca corte pos:0',
      '10:00:02 noAr srt:SRT-1 corte pos:0',
      '10:00:02 noAr fixo:contingencia corte pos:0',
      '10:00:03 noAr srt:SRT-1 corte pos:0',
    ]);
    expect(ocorrencias).toEqual([
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'nada', em: h('10:00') },
      { tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: false, em: h('10:00') },
    ]);
  });

  it('com a tela no ar, a fonte fixa pedida é tentada de novo a cada 30 s até entrar (I1)', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
    await aplicar('10:00');
    vmix.falharNoAr('fixo:redeMinas');
    await aplicar('10:30');
    await aplicar('10:30:29');
    await aplicar('10:30:30'); // falha de novo: a tela continua (sem novo corte para ela)
    vmix.normalizarNoAr('fixo:redeMinas');
    await aplicar('10:30:59');
    await aplicar('10:31:00');
    await aplicar('10:31:30');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:30:00 noAr fixo:redeMinas corte pos:0',
      '10:30:00 noAr fixo:telaSeguranca corte pos:0',
      '10:30:30 noAr fixo:redeMinas corte pos:0',
      '10:31:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(ocorrencias).toEqual([{ tipo: 'fonteFixaFalhou', papel: 'redeMinas', telaNoAr: true, em: h('10:30') }]);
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

  it('GC que não sai é tentado de novo a cada 5 s (não a cada tick) até sair; gcPreso uma vez por sequência', async () => {
    const { gc, ocorrencias, aplicar } = montar(grade([G]));
    await aplicar('12:00:05');
    gc.falharGc('gc1');
    for (const hora of ['12:00:13', '12:00:14', '12:00:17', '12:00:18']) await aplicar(hora);
    gc.normalizarGc('gc1');
    for (const hora of ['12:00:22', '12:00:23', '12:00:24']) await aplicar(hora);
    expect(gc.chamadas).toEqual([
      '12:00:05 gc entrar gc1',
      '12:00:13 gc sair gc1',
      '12:00:18 gc sair gc1',
      '12:00:23 gc sair gc1',
    ]);
    expect(ocorrencias).toEqual([{ tipo: 'gcPreso', gcPadraoId: 'gc1', em: h('12:00:13') }]);
  });

  it('ordem do tick: arquivo do segmento atual, corte, demais cargas, descarga (I4)', async () => {
    // A 10:00–10:30, B 10:30–10:32, C 10:32–11:02: às 10:30 a carga de C não atrasa o corte para B. A descarga de A
    // espera um tick sem carga em andamento (no adaptador ela ficaria na fila atrás da carga de C).
    const g = grade([gravado('A', 30, '10:00'), gravado('B', 2), gravado('C', 30)]);
    const { vmix, aplicar } = montar(g);
    for (const hora of ['09:58', '10:00', '10:28', '10:30', '10:30:01']) await aplicar(hora);
    expect(vmix.chamadas).toEqual([
      '09:58:00 carregar A:item C:/videos/A.mp4',
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:28:00 carregar B:item C:/videos/B.mp4',
      '10:30:00 noAr carregado:B:item corte pos:0',
      '10:30:00 carregar C:item C:/videos/C.mp4',
      '10:30:01 descarregar A:item',
    ]);

    // Serviço que (re)começa às 10:30 sem nada carregado: só o arquivo de B vem antes do corte.
    const novo = montar(g);
    await novo.aplicar('10:30');
    expect(novo.vmix.chamadas).toEqual([
      '10:30:00 carregar B:item C:/videos/B.mp4',
      '10:30:00 noAr carregado:B:item corte pos:0',
      '10:30:00 carregar C:item C:/videos/C.mp4',
    ]);
  });

  it('gravação pela diferença', async () => {
    const { vmix, aplicar } = montar(grade([gravado('D', 40, '09:30', { gravar: true })]));
    for (const hora of ['09:30', '09:31', '10:10']) await aplicar(hora);
    expect(vmix.chamadas.filter((c) => c.includes('gravacao'))).toEqual([
      '09:30:00 gravacao iniciar',
      '10:10:00 gravacao parar',
    ]);
  });

  it('gravação por item: dois itens seguidos com gravar param e iniciam na troca (I9)', async () => {
    const { vmix, aplicar } = montar(
      grade([gravado('D', 40, '09:30', { gravar: true }), gravado('E', 30, undefined, { gravar: true })]),
    );
    for (const hora of ['09:30', '09:31', '10:10', '10:11', '10:40']) await aplicar(hora);
    expect(vmix.chamadas.filter((c) => c.includes('gravacao'))).toEqual([
      '09:30:00 gravacao iniciar',
      '10:10:00 gravacao parar',
      '10:10:00 gravacao iniciar',
      '10:40:00 gravacao parar',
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
    // Retomar esquece o vMix: recarrega o arquivo e confirma a gravação parada, mas o que importa é o corte.
    expect(noAr(vmix.chamadas.slice(antes))).toEqual(['10:06:00 noAr carregado:A:item corte pos:360000']);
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
    expect(sem.ocorrencias).toEqual([{ tipo: 'fonteFixaFalhou', papel: 'redeMinas', telaNoAr: false, em: h('10:30') }]);
  });

  it('arquivo que falha ao entrar no ar vira um fato só, depois de 10 s de tentativas (I5)', async () => {
    const { vmix, fatos, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
    vmix.falharNoAr('carregado:A:item');
    for (const hora of ['10:00', '10:00:01', '10:00:09', '10:00:10', '10:00:11']) await aplicar(hora);
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:00:01 noAr carregado:A:item corte pos:1000',
      '10:00:09 noAr carregado:A:item corte pos:9000',
      '10:00:10 noAr carregado:A:item corte pos:10000',
    ]);
    expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', caminho: 'C:/videos/A.mp4', em: h('10:00:10') }]);
  });

  it('corte para arquivo carregado que falha uma vez: contingência por baixo e nova tentativa em corte (I5)', async () => {
    const fade = { tipo: 'fade' as const, duracaoMs: 1000 };
    const { vmix, fatos, aplicar } = montar(grade([gravado('A', 45, '10:00', { transicao: fade }), gravado('B', 30, '11:00')]));
    await aplicar('09:58');
    vmix.falharNoAr('carregado:A:item');
    await aplicar('10:00');
    vmix.normalizarNoAr('carregado:A:item');
    await aplicar('10:00:01'); // ainda "natural" (< 2 s), mas a nova tentativa é corte na posição do relógio
    await aplicar('10:10');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item fade:1000 pos:0',
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:00:01 noAr carregado:A:item corte pos:1000',
    ]);
    expect(fatos).toEqual([]);
  });

  it('arquivo que falha com a contingência já no ar não corta para ela de novo (I5)', async () => {
    const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]));
    for (const hora of ['10:00', '10:30', '10:58']) await aplicar(hora);
    vmix.falharNoAr('carregado:B:item');
    await aplicar('11:00');
    vmix.normalizarNoAr('carregado:B:item');
    await aplicar('11:00:01');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:30:00 noAr fixo:contingencia corte pos:0',
      '11:00:00 noAr carregado:B:item corte pos:0',
      '11:00:01 noAr carregado:B:item corte pos:1000',
    ]);
  });

  it('live que falha: contingência por baixo uma vez, live tentada a cada tick, ocorrência uma por sequência', async () => {
    const { vmix, fatos, ocorrencias, aplicar } = montar(
      grade([gravado('A', 30, '10:00'), live('L', 'SRT-1', undefined, '11:00')]),
      { iniciais: [sinal('SRT-1', true, '09:00')] },
    );
    await aplicar('10:00');
    vmix.falharNoAr('srt:SRT-1');
    await aplicar('10:30');
    await aplicar('10:30:01');
    vmix.normalizarNoAr('srt:SRT-1');
    await aplicar('10:30:02');
    await aplicar('10:30:03');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:30:00 noAr srt:SRT-1 corte pos:0',
      '10:30:00 noAr fixo:contingencia corte pos:0',
      '10:30:01 noAr srt:SRT-1 corte pos:0',
      '10:30:02 noAr srt:SRT-1 corte pos:0',
    ]);
    expect(ocorrencias).toEqual([{ tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em: h('10:30') }]);

    // Depois de a live ter entrado, uma nova sequência de falhas volta a gerar a ocorrência.
    fatos.push(sinal('SRT-1', false, '10:40'), sinal('SRT-1', true, '10:40:30'));
    vmix.falharNoAr('srt:SRT-1');
    await aplicar('10:40:15');
    await aplicar('10:40:30');
    expect(ocorrencias).toEqual([
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em: h('10:30') },
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em: h('10:40:30') },
    ]);
  });

  it('live e contingência que falham: tela de segurança uma vez, só a live é tentada de novo', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
      iniciais: [sinal('SRT-1', true, '09:59')],
    });
    vmix.falharNoAr('srt:SRT-1');
    vmix.falharNoAr('fixo:contingencia');
    await aplicar('10:00');
    await aplicar('10:00:01');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr srt:SRT-1 corte pos:0',
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:00:00 noAr fixo:telaSeguranca corte pos:0',
      '10:00:01 noAr srt:SRT-1 corte pos:0',
    ]);
    expect(ocorrencias).toEqual([
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'telaSeguranca', em: h('10:00') },
      { tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: true, em: h('10:00') },
    ]);
  });

  it('gravação que falha vira ocorrência e é tentada de novo', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([gravado('D', 40, '09:30', { gravar: true })]));
    vmix.falharGravacao();
    await aplicar('09:30');
    await aplicar('09:30:01');
    expect(vmix.chamadas.filter((c) => c.includes('gravacao'))).toEqual([
      '09:30:00 gravacao iniciar',
      '09:30:01 gravacao iniciar',
    ]);
    expect(ocorrencias).toEqual([
      { tipo: 'gravacaoFalhou', em: h('09:30') },
      { tipo: 'gravacaoFalhou', em: h('09:30:01') },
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

  it('GC que volta a ser desejado sem ter saído não gera segundo gcPreso', async () => {
    const gcL = [{ gcPadraoId: 'gcL', referencia: 'inicio' as const, deslocamentoMs: 0, duracaoMs: 3_600_000 }];
    const { gc, fatos, ocorrencias, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00', { gcs: gcL })]), {
      iniciais: [sinal('SRT-1', true, '09:59')],
    });
    await aplicar('10:00');
    gc.falharGc('gcL'); // a saída falha daqui em diante

    // A live cai: contingência no lugar, o GC deixa de ser desejado e a saída falha.
    fatos.push(sinal('SRT-1', false, '10:10'));
    await aplicar('10:10:15');
    expect(ocorrencias).toEqual([{ tipo: 'gcPreso', gcPadraoId: 'gcL', em: h('10:10:15') }]);

    // A live volta (o GC é desejado de novo, sem nunca ter saído) e cai outra vez: a mesma sequência de falhas.
    fatos.push(sinal('SRT-1', true, '10:10:20'));
    await aplicar('10:10:20');
    fatos.push(sinal('SRT-1', false, '10:11'));
    await aplicar('10:11:15');
    expect(gc.chamadas).toEqual(['10:00:00 gc entrar gcL', '10:10:15 gc sair gcL', '10:11:15 gc sair gcL']);
    expect(ocorrencias.filter((o) => o.tipo === 'gcPreso')).toHaveLength(1);
  });

  it('live sem sinal fora do ar: não corta para ela nem gera liveFalhou; a camada no ar fica até o sinal voltar', async () => {
    const { vmix, fatos, ocorrencias, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
      iniciais: [sinal('SRT-1', true, '09:59')],
    });
    vmix.falharNoAr('srt:SRT-1');
    await aplicar('10:00'); // o corte falha: contingência por baixo
    // O sinal some às 10:10 e o vMix volta: a linha ainda pede a live (15 s de imagem parada), mas ela não entra.
    vmix.normalizarNoAr('srt:SRT-1');
    fatos.push(sinal('SRT-1', false, '10:10'));
    await aplicar('10:10:05', ['SRT-1']);
    await aplicar('10:10:06', ['SRT-1']);
    expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr srt:SRT-1 corte pos:0', '10:00:00 noAr fixo:contingencia corte pos:0']);
    expect(ocorrencias).toEqual([{ tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em: h('10:00') }]);

    // O sinal volta: a live, que não foi dada como aplicada, entra no tick seguinte.
    fatos.push(sinal('SRT-1', true, '10:10:10'));
    await aplicar('10:10:10');
    expect(noAr(vmix.chamadas).slice(2)).toEqual(['10:10:10 noAr srt:SRT-1 corte pos:0']);
  });

  it('live sem sinal com nada posto no ar (serviço reiniciado nos 15 s): contingência, não a live', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
      iniciais: [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:10')],
    });
    await aplicar('10:10:05', ['SRT-1']);
    await aplicar('10:10:06', ['SRT-1']);
    expect(noAr(vmix.chamadas)).toEqual(['10:10:05 noAr fixo:contingencia corte pos:0']);
    expect(ocorrencias).toEqual([]);
  });

  it('reserva continua no ar quando o corte para a live que chegou falha', async () => {
    const { vmix, fatos, ocorrencias, aplicar } = montar(
      grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('RB', 40) })]),
    );
    await aplicar('10:03'); // contingência de espera; a reserva entra às 10:05
    await aplicar('10:05');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:03:00 noAr fixo:contingencia corte pos:0',
      '10:05:00 noAr carregado:L:reserva corte pos:0',
    ]);

    // O sinal chega (às 10:09:50: com a reserva no ar, a live entra com 10 s de sinal), mas o vMix não aceita a
    // live: a reserva fica no ar (nada de contingência por cima), e a live é tentada de novo a cada tick.
    vmix.falharNoAr('srt:SRT-1');
    fatos.push(sinal('SRT-1', true, '10:09:50'));
    await aplicar('10:10');
    await aplicar('10:10:01');
    expect(noAr(vmix.chamadas)).toEqual([
      '10:03:00 noAr fixo:contingencia corte pos:0',
      '10:05:00 noAr carregado:L:reserva corte pos:0',
      '10:10:00 noAr srt:SRT-1 corte pos:0',
      '10:10:01 noAr srt:SRT-1 corte pos:0',
    ]);
    expect(ocorrencias).toEqual([{ tipo: 'liveFalhou', input: 'SRT-1', noAr: 'reserva', em: h('10:10') }]);
  });

  it('a sequência de falhas da live acaba quando o item muda: outra live no mesmo input avisa de novo', async () => {
    // A e B usam o SRT-1, e o vMix não aceita a live em nenhuma das duas.
    const { vmix, ocorrencias, aplicar } = montar(
      grade([live('A', 'SRT-1', '10:00', '10:30'), live('B', 'SRT-1', undefined, '11:00')]),
      { iniciais: [sinal('SRT-1', true, '09:59')] },
    );
    vmix.falharNoAr('srt:SRT-1');
    await aplicar('10:00');
    await aplicar('10:00:01'); // mesma live, mesma sequência: sem ocorrência nova
    await aplicar('10:15');
    expect(ocorrencias).toEqual([{ tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em: h('10:00') }]);

    await aplicar('10:30'); // B começa: outra live, outra sequência
    await aplicar('10:30:01');
    expect(ocorrencias).toEqual([
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em: h('10:00') },
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em: h('10:30') },
    ]);
  });

  it('assumirManual durante aplicar para as fases seguintes', async () => {
    // Às 10:29 o tick teria: carregar A, cortar para A, pré-carregar B, entrar o GC e iniciar a gravação.
    const gcA = [{ gcPadraoId: 'gcA', referencia: 'inicio' as const, deslocamentoMs: 0, duracaoMs: 40 * 60_000 }];
    const { vmix, gc, executor, aplicar } = montar(
      grade([gravado('A', 30, '10:00', { gravar: true, gcs: gcA }), gravado('B', 30)]),
    );
    vmix.atraso(50);
    const emAndamento = aplicar('10:29');
    // Entre o começo do corte (50 ms) e o seu fim (100 ms).
    await new Promise((resolve) => setTimeout(resolve, 75));
    executor.assumirManual();
    await emAndamento;

    expect(vmix.chamadas).toEqual([
      '10:29:00 carregar A:item C:/videos/A.mp4',
      '10:29:00 noAr carregado:A:item corte pos:1740000',
    ]);
    expect(gc.chamadas).toEqual([]);
  });
  describe('redefinir (estado do vMix desconhecido)', () => {
    const GCS = ['gc1', 'gc2'];

    it('redefinir: sai todo GC da grade não desejado e entra o desejado', async () => {
      const { gc, executor, aplicar } = montar(grade([G]), { gcsDaGrade: GCS });
      await aplicar('12:00:06'); // gc1 desejado (início +5 s, por 8 s); a fonte própria entra no ar
      expect(gc.chamadas).toEqual(['12:00:06 gc entrar gc1']);

      executor.redefinir();
      await aplicar('12:00:07');
      // gc2 pode estar no ar (não se sabe): sai. gc1 é desejado: é confirmado com `entrar`, mesmo contado como no ar.
      expect(gc.chamadas.slice(1)).toEqual(['12:00:07 gc sair gc2', '12:00:07 gc entrar gc1']);

      // Resolvido: o tick seguinte não repete nada.
      await aplicar('12:00:08');
      expect(gc.chamadas).toHaveLength(3);
    });

    it('redefinir: GC da grade que não sai segue o caminho normal (gcPreso uma vez, nova tentativa a cada 5 s)', async () => {
      const { gc, ocorrencias, executor, aplicar } = montar(grade([G]), { gcsDaGrade: GCS });
      gc.falharGc('gc2');
      executor.redefinir();
      for (const hora of ['12:00:07', '12:00:08', '12:00:12']) await aplicar(hora);
      expect(gc.chamadas).toEqual([
        '12:00:07 gc sair gc2',
        '12:00:07 gc entrar gc1',
        '12:00:12 gc sair gc2',
      ]);
      expect(ocorrencias).toEqual([{ tipo: 'gcPreso', gcPadraoId: 'gc2', em: h('12:00:07') }]);
    });

    it('redefinir: gravação desconhecida', async () => {
      // Desejada nenhuma: só `parar` (o vMix pode estar gravando), uma vez.
      const sem = montar(grade([gravado('D', 40, '09:30')]));
      await sem.aplicar('09:35');
      sem.executor.redefinir();
      await sem.aplicar('09:36');
      await sem.aplicar('09:37');
      expect(sem.vmix.chamadas.filter((c) => c.includes('gravacao'))).toEqual(['09:36:00 gravacao parar']);

      // Desejada 'G': só `iniciar`, sem parar antes (a ação é idempotente no adaptador).
      const com = montar(grade([gravado('G', 45, '12:00', { gravar: true })]));
      await com.aplicar('12:01');
      com.executor.redefinir();
      await com.aplicar('12:02');
      await com.aplicar('12:03');
      expect(com.vmix.chamadas.filter((c) => c.includes('gravacao'))).toEqual([
        '12:01:00 gravacao iniciar',
        '12:02:00 gravacao iniciar',
      ]);

      // Se o pedido falha, a gravação segue desconhecida e o mesmo pedido é repetido no tick seguinte.
      const falha = montar(grade([gravado('D', 40, '09:30')]));
      await falha.aplicar('09:35');
      falha.executor.redefinir();
      falha.vmix.falharGravacao();
      await falha.aplicar('09:36');
      await falha.aplicar('09:36:01');
      expect(falha.vmix.chamadas.filter((c) => c.includes('gravacao'))).toEqual([
        '09:36:00 gravacao parar',
        '09:36:01 gravacao parar',
      ]);
      expect(falha.ocorrencias).toHaveLength(2);
    });

    it('redefinir no meio de um gravado: recarrega e corta na posição do relógio', async () => {
      const { vmix, executor, aplicar } = montar(grade([G]), { gcsDaGrade: GCS });
      await aplicar('12:10');
      const antes = vmix.chamadas.length;

      // Sem `redefinir` o tick seguinte não faria nada (G já é a fonte aplicada).
      executor.redefinir();
      await aplicar('12:20');
      expect(vmix.chamadas.slice(antes).filter((c) => !c.includes('gravacao'))).toEqual([
        '12:20:00 carregar G:item C:/videos/G.mp4',
        '12:20:00 noAr carregado:G:item corte pos:1200000',
      ]);
    });

    it('redefinir esquece as sequências de falha: ocorrência nova para a mesma falha', async () => {
      const { vmix, ocorrencias, executor, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
        iniciais: [sinal('SRT-1', true, '09:59')],
      });
      vmix.falharNoAr('srt:SRT-1');
      await aplicar('10:00');
      await aplicar('10:00:01');
      expect(ocorrencias.filter((o) => o.tipo === 'liveFalhou')).toHaveLength(1);

      executor.redefinir();
      await aplicar('10:00:02');
      expect(ocorrencias.filter((o) => o.tipo === 'liveFalhou')).toHaveLength(2);
    });

    it('retomar zera as novas tentativas', async () => {
      const { vmix, fatos, executor, aplicar } = montar(grade([G]));
      vmix.falharNoAr('carregado:G:item');
      await aplicar('12:00'); // o corte falha: a sequência de novas tentativas começa às 12:00:00
      executor.assumirManual(); // antes dos 10 s
      await aplicar('12:00:05');
      expect(fatos).toEqual([]);

      // Sem zerar, herdaria o `desde` de 12:00:00 e desistiria na hora.
      executor.retomar();
      await aplicar('12:06');
      await aplicar('12:06:05');
      await aplicar('12:06:09');
      expect(fatos).toEqual([]);
      await aplicar('12:06:10');
      expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'G', alvo: 'item', caminho: 'C:/videos/G.mp4', em: h('12:06:10') }]);
    });

    it('fonteAplicada: rótulo da fonte dada como aplicada; null depois de redefinir', async () => {
      const { executor, aplicar } = montar(grade([G]));
      expect(executor.fonteAplicada).toBeNull();
      await aplicar('12:00');
      expect(executor.fonteAplicada).toBe('carregado:G:item');
      executor.redefinir();
      expect(executor.fonteAplicada).toBeNull();
    });

    it('redefinir não muda o manual', () => {
      const { executor } = montar(grade([G]));
      executor.assumirManual();
      executor.redefinir();
      expect(executor.manual).toBe(true);
    });
  });

  describe('chamadas lentas não seguram o corte (pré-cargas e GCs)', () => {
    it('pré-carga lenta não segura o corte do tick seguinte', async () => {
      // A 10:00–10:30, C 10:30–10:31, B 10:31–11:01. Às 10:29 a pré-carga de B fica pendurada (no vMix real, um
      // arquivo que não abre segura `carregar` até ~32 s); às 10:30 vence o fim de A e o corte para C não espera B.
      const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00'), gravado('C', 1), gravado('B', 30)]));
      vmix.segurar('carregar B:item');
      for (const hora of ['09:58', '10:00', '10:28']) await aplicar(hora);
      expect(await terminou(aplicar('10:29'))).toBe(true);
      expect(await terminou(aplicar('10:30'))).toBe(true);
      expect(noAr(vmix.chamadas)).toEqual([
        '10:00:00 noAr carregado:A:item corte pos:0',
        '10:30:00 noAr carregado:C:item corte pos:0',
      ]);
      expect(vmix.retidas.map((r) => r.chamada)).toEqual(['carregar B:item C:/videos/B.mp4']);

      // B termina bem depois e fica carregado: o corte das 10:31 não carrega de novo.
      vmix.retida('carregar B:item').resolver();
      await esvaziar();
      await aplicar('10:31');
      expect(cargasDe(vmix.chamadas, 'B:item')).toEqual(['10:29:00 carregar B:item C:/videos/B.mp4']);
      expect(noAr(vmix.chamadas).slice(-1)).toEqual(['10:31:00 noAr carregado:B:item corte pos:0']);
    });

    it('falha de pré-carga vira fato no tick seguinte, uma vez', async () => {
      // Sem realimentar: a linha continua pedindo A, então quem não repete é o executor.
      const { vmix, fatos, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
      vmix.segurar('carregar A:item');
      const primeiro = aplicar('09:58');
      expect(await terminou(primeiro)).toBe(true);
      expect(await primeiro).toEqual({ fatos: [], ocorrencias: [] });
      vmix.retida('carregar A:item').rejeitar();
      await esvaziar();
      expect(fatos).toEqual([]);

      // O fato sai no tick que drena a falha, com a hora dele.
      expect((await aplicar('09:58:05')).fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', caminho: 'C:/videos/A.mp4', em: h('09:58:05') }]);
      for (const hora of ['09:58:06', '09:59', '10:00']) await aplicar(hora);
      expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', caminho: 'C:/videos/A.mp4', em: h('09:58:05') }]);
      expect(cargasDe(vmix.chamadas, 'A:item')).toEqual(['09:58:00 carregar A:item C:/videos/A.mp4']);
      expect(noAr(vmix.chamadas)).toEqual([]);

      // A falha que chega no meio de um `aplicar` (aqui, durante o corte para Y) não é disparada de novo nele e vira
      // fato no seguinte. X 09:30–10:00, Y 10:00–10:01, Z a partir de 10:01 (pré-carga desde 09:59).
      const meio = montar(grade([gravado('X', 30, '09:30'), gravado('Y', 1), gravado('Z', 30)]));
      meio.vmix.segurar('carregar Z:item');
      await meio.aplicar('09:59');
      meio.vmix.segurar('noAr carregado:Y:item');
      const corte = meio.aplicar('10:00');
      expect(await terminou(corte)).toBe(false);
      meio.vmix.retida('carregar Z:item').rejeitar();
      await esvaziar();
      meio.vmix.retida('noAr carregado:Y:item').resolver();
      expect((await corte).fatos).toEqual([]);
      expect((await meio.aplicar('10:00:01')).fatos).toEqual([
        { tipo: 'arquivoFalhou', itemId: 'Z', alvo: 'item', caminho: 'C:/videos/Z.mp4', em: h('10:00:01') },
      ]);
      expect(cargasDe(meio.vmix.chamadas, 'Z:item')).toEqual(['09:59:00 carregar Z:item C:/videos/Z.mp4']);
    });

    it('segmento atual em carga: espera a mesma promessa, uma só chamada carregar', async () => {
      const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00'), gravado('B', 30)]));
      vmix.segurar('carregar B:item');
      await aplicar('10:00');
      expect(await terminou(aplicar('10:28'))).toBe(true); // dispara a pré-carga de B, sem esperar

      // 10:30: B é o segmento atual e ainda está carregando. O corte precisa do arquivo: espera essa mesma carga.
      const corte = aplicar('10:30');
      expect(await terminou(corte)).toBe(false);
      expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);
      vmix.retida('carregar B:item').resolver();
      await corte;
      expect(noAr(vmix.chamadas)).toEqual([
        '10:00:00 noAr carregado:A:item corte pos:0',
        '10:30:00 noAr carregado:B:item corte pos:0',
      ]);
      expect(cargasDe(vmix.chamadas, 'B:item')).toEqual(['10:28:00 carregar B:item C:/videos/B.mp4']);

      // Se essa carga falha, o fato sai no próprio tick do corte (uma vez), e não há corte para B.
      const falha = montar(grade([gravado('A', 30, '10:00'), gravado('B', 30)]), { realimentar: false });
      falha.vmix.segurar('carregar B:item');
      for (const hora of ['10:00', '10:28']) await falha.aplicar(hora);
      const corteFalho = falha.aplicar('10:30');
      expect(await terminou(corteFalho)).toBe(false);
      falha.vmix.retida('carregar B:item').rejeitar();
      expect((await corteFalho).fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'B', alvo: 'item', caminho: 'C:/videos/B.mp4', em: h('10:30') }]);
      await falha.aplicar('10:30:01');
      expect(falha.fatos).toHaveLength(1);
      expect(cargasDe(falha.vmix.chamadas, 'B:item')).toEqual(['10:28:00 carregar B:item C:/videos/B.mp4']);
      expect(noAr(falha.vmix.chamadas)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);
    });

    it('descarga não espera atrás de pré-carga lenta', async () => {
      // Como no adaptador real, carregar e descarregar dividem uma fila. A 10:00–10:30, vinheta V1 de 15 s, V2 até
      // 10:32, B às 10:32. A pré-carga de B (desde 10:30) fica pendurada; a descarga de A, que no fim de A sairia
      // atrás dela na fila, seguraria o tick das 10:30 e, no Motor, o corte para V2 às 10:30:15 seria pulado.
      const arquivo = (id: string, duracaoMs: number) => ({ arquivo: { caminho: `C:/videos/${id}.mp4`, duracaoMs } });
      const g = grade([
        gravado('A', 30, '10:00'),
        gravado('V1', 0, undefined, arquivo('V1', 15_000)),
        gravado('V2', 0, undefined, arquivo('V2', 105_000)),
        gravado('B', 30, '10:32'),
      ]);
      const { vmix, aplicar } = montar(g, { filaDeCargas: true });
      vmix.segurar('carregar B:item');
      for (const hora of ['09:58', '10:00', '10:28', '10:28:15']) {
        await aplicar(hora);
        await esvaziar();
      }
      expect(await terminou(aplicar('10:30'))).toBe(true);
      expect(await terminou(aplicar('10:30:15'))).toBe(true);
      expect(noAr(vmix.chamadas).slice(-2)).toEqual([
        '10:30:00 noAr carregado:V1:item corte pos:0',
        '10:30:15 noAr carregado:V2:item corte pos:0',
      ]);
      // Com B em andamento, nada é descarregado (nem A, nem V1, que já saiu do ar).
      expect(vmix.chamadas.filter((c) => c.includes(' descarregar '))).toEqual([]);

      // B termina: o primeiro tick sem carga em andamento descarrega as sobras, uma vez.
      vmix.retida('carregar B:item').resolver();
      await esvaziar();
      for (const hora of ['10:30:16', '10:30:17']) {
        await aplicar(hora);
        await esvaziar();
      }
      expect(vmix.chamadas.filter((c) => c.includes(' descarregar '))).toEqual([
        '10:30:16 descarregar A:item',
        '10:30:16 descarregar V1:item',
      ]);
      expect(cargasDe(vmix.chamadas, 'B:item')).toHaveLength(1);
    });

    it('sobras: chave em andamento não é descarregada', async () => {
      // A reserva de L (no ar a partir de 10:05) começa a carregar às 10:03; às 10:04 a live chega e a reserva deixa
      // de ser necessária enquanto ainda carrega.
      const { vmix, fatos, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('RB', 40) })]));
      vmix.segurar('carregar L:reserva');
      expect(await terminou(aplicar('10:03'))).toBe(true);
      fatos.push(sinal('SRT-1', true, '10:04'));
      await aplicar('10:04');
      await aplicar('10:04:01');
      expect(noAr(vmix.chamadas).slice(-1)).toEqual(['10:04:00 noAr srt:SRT-1 corte pos:0']);
      expect(vmix.chamadas.filter((c) => c.includes(' descarregar '))).toEqual([]);

      // A carga termina depois e não é mais necessária: o tick seguinte a descarrega pelo caminho normal.
      vmix.retida('carregar L:reserva').resolver();
      await esvaziar();
      await aplicar('10:04:02');
      await aplicar('10:04:03');
      expect(vmix.chamadas.filter((c) => c.includes(' descarregar '))).toEqual(['10:04:02 descarregar L:reserva']);
    });

    it('redefinir ignora carga da época anterior', async () => {
      // A carga de A, disparada antes de `redefinir`, termina depois dele: A não conta como carregado e o próximo
      // `aplicar` chama `carregar` de novo (o adaptador adota o input que ficou no vMix).
      const ok = montar(grade([gravado('A', 30, '10:00')]));
      ok.vmix.segurar('carregar A:item');
      expect(await terminou(ok.aplicar('09:58'))).toBe(true);
      ok.executor.redefinir();
      ok.vmix.retida('carregar A:item').resolver();
      await esvaziar();
      expect(await terminou(ok.aplicar('09:58:01'))).toBe(true);
      expect(cargasDe(ok.vmix.chamadas, 'A:item')).toEqual([
        '09:58:00 carregar A:item C:/videos/A.mp4',
        '09:58:01 carregar A:item C:/videos/A.mp4',
      ]);
      ok.vmix.retida('carregar A:item').resolver();
      await esvaziar();
      await ok.aplicar('10:00');
      expect(cargasDe(ok.vmix.chamadas, 'A:item')).toHaveLength(2);
      expect(noAr(ok.vmix.chamadas).slice(-1)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);

      // O equivalente para a falha: nenhum fato; a nova época carrega de novo.
      const falha = montar(grade([gravado('A', 30, '10:00')]));
      falha.vmix.segurar('carregar A:item');
      expect(await terminou(falha.aplicar('09:58'))).toBe(true);
      falha.executor.redefinir();
      falha.vmix.retida('carregar A:item').rejeitar();
      await esvaziar();
      await falha.aplicar('09:58:01');
      falha.vmix.retida('carregar A:item').resolver();
      await esvaziar();
      await falha.aplicar('10:00');
      expect(falha.fatos).toEqual([]);
      expect(noAr(falha.vmix.chamadas).slice(-1)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);

      // Também a falha que terminou antes de `redefinir` mas ainda não tinha sido drenada.
      const antes = montar(grade([gravado('A', 30, '10:00')]));
      antes.vmix.segurar('carregar A:item');
      expect(await terminou(antes.aplicar('09:58'))).toBe(true);
      antes.vmix.retida('carregar A:item').rejeitar();
      await esvaziar();
      antes.executor.redefinir();
      expect(await terminou(antes.aplicar('09:58:01'))).toBe(true);
      expect(antes.fatos).toEqual([]);
      expect(cargasDe(antes.vmix.chamadas, 'A:item')).toHaveLength(2);

      // `redefinir` enquanto o corte espera a carga do segmento atual: esse `aplicar` para depois da fase (o que ele
      // sabia do vMix não vale mais) e o seguinte recarrega e corta, sem fato.
      const meio = montar(grade([G]));
      meio.vmix.segurar('carregar G:item');
      const emAndamento = meio.aplicar('12:10');
      expect(await terminou(emAndamento)).toBe(false);
      meio.executor.redefinir();
      meio.vmix.retida('carregar G:item').rejeitar();
      expect(await emAndamento).toEqual({ fatos: [], ocorrencias: [] });
      expect(noAr(meio.vmix.chamadas)).toEqual([]);
      const seguinte = meio.aplicar('12:10:01');
      await esvaziar();
      meio.vmix.retida('carregar G:item').resolver();
      await seguinte;
      expect(cargasDe(meio.vmix.chamadas, 'G:item')).toHaveLength(2);
      expect(noAr(meio.vmix.chamadas)).toEqual(['12:10:01 noAr carregado:G:item corte pos:601000']);
      expect(meio.fatos).toEqual([]);
    });

    it('GCs: saídas em paralelo, depois entradas em paralelo', async () => {
      // s1–s3 ficam 10 s no ar; e1–e3 entram quando eles saem. Cada chamada ao NTV-GC leva 1 s (relógio virtual).
      const acao = (gcPadraoId: string, deslocamentoMs: number) => ({
        gcPadraoId,
        referencia: 'inicio' as const,
        deslocamentoMs,
        duracaoMs: 10_000,
      });
      const gcs = [acao('s1', 0), acao('s2', 0), acao('s3', 0), acao('e1', 10_000), acao('e2', 10_000), acao('e3', 10_000)];
      const g = grade([gravado('A', 30, '10:00', { gcs })]);
      const { gc, ocorrencias, aplicar } = montar(g);
      await aplicar('10:00');
      expect(gc.chamadas).toEqual(['10:00:00 gc entrar s1', '10:00:00 gc entrar s2', '10:00:00 gc entrar s3']);

      // 3 saídas e 3 entradas: cerca de 2 s, não 6.
      gc.segurar();
      for (const id of ['s2', 's3', 'e1', 'e3']) gc.falharGc(id);
      expect(await emSegundos(gc, aplicar('10:00:10'))).toEqual([
        'gc sair s1 | gc sair s2 | gc sair s3',
        'gc entrar e1 | gc entrar e2 | gc entrar e3',
      ]);
      // Ocorrências na ordem dos ids, não na ordem em que as chamadas terminaram (de trás para frente).
      expect(ocorrencias).toEqual([
        { tipo: 'gcPreso', gcPadraoId: 's2', em: h('10:00:10') },
        { tipo: 'gcPreso', gcPadraoId: 's3', em: h('10:00:10') },
        { tipo: 'gcFalhou', gcPadraoId: 'e1', itemId: 'A', em: h('10:00:10') },
        { tipo: 'gcFalhou', gcPadraoId: 'e3', itemId: 'A', em: h('10:00:10') },
      ]);

      // As saídas terminam antes da primeira entrada começar: com uma saída ainda em curso, nenhuma entrada.
      const outro = montar(g);
      await outro.aplicar('10:00');
      outro.gc.segurar();
      const emAndamento = outro.aplicar('10:00:10');
      await esvaziar();
      outro.gc.retida('sair s3').resolver();
      outro.gc.retida('sair s1').resolver();
      await esvaziar();
      expect(outro.gc.retidas.map((r) => r.chamada)).toEqual(['gc sair s2']);
      outro.gc.retida('sair s2').resolver();
      await esvaziar();
      expect(outro.gc.retidas.map((r) => r.chamada)).toEqual(['gc entrar e1', 'gc entrar e2', 'gc entrar e3']);
      for (const id of ['e1', 'e2', 'e3']) outro.gc.retida(`entrar ${id}`).resolver();
      await emAndamento;
      expect(outro.ocorrencias).toEqual([]);
    });
  });

  // Plano 3: a edição da grade armada pode trocar o arquivo de um item que ainda não começou.
  describe('caminho das cargas', () => {
    /** Só A, fixo às 10:00, de 30 min, com o arquivo `caminho`. */
    const soA = (caminho: string) => grade([gravado('A', 30, '10:00', { arquivo: { caminho, duracaoMs: 30 * 60_000 } })]);
    const X = 'C:/videos/X.mp4';
    const Y = 'C:/videos/Y.mp4';

    it('caminho trocado de um arquivo carregado: descarrega o antigo e carrega o novo', async () => {
      // Na pré-carga: a descarga vem antes da carga (no adaptador, a descarga tira todo input da chave).
      const { vmix, aplicar, trocarGrade } = montar(soA(X));
      await aplicar('09:58');
      trocarGrade(soA(Y));
      await aplicar('09:59');
      await aplicar('10:00');
      expect(vmix.chamadas).toEqual([
        `09:58:00 carregar A:item ${X}`,
        '09:59:00 descarregar A:item',
        `09:59:00 carregar A:item ${Y}`,
        '10:00:00 noAr carregado:A:item corte pos:0',
      ]);

      // No arquivo do segmento atual: a troca chega no tick do corte, que descarrega, carrega o novo e corta.
      const noCorte = montar(soA(X));
      await noCorte.aplicar('09:58');
      noCorte.trocarGrade(soA(Y));
      await noCorte.aplicar('10:00');
      expect(noCorte.vmix.chamadas).toEqual([
        `09:58:00 carregar A:item ${X}`,
        '10:00:00 descarregar A:item',
        `10:00:00 carregar A:item ${Y}`,
        '10:00:00 noAr carregado:A:item corte pos:0',
      ]);
    });

    it('carga que falhou é tentada de novo com outro caminho', async () => {
      // Sem realimentar: a linha não vê a falha de X, então quem decide tentar Y é o executor.
      const { vmix, fatos, aplicar, trocarGrade } = montar(soA(X), { realimentar: false });
      vmix.falharCarregar(X);
      await aplicar('09:58');
      await aplicar('09:58:01'); // a falha de X vira fato; X não é tentado de novo
      await aplicar('09:58:30');
      trocarGrade(soA(Y));
      await aplicar('09:59');
      await aplicar('10:00');
      expect(vmix.chamadas).toEqual([
        `09:58:00 carregar A:item ${X}`,
        `09:59:00 carregar A:item ${Y}`, // X nunca carregou: nada a descarregar
        '10:00:00 noAr carregado:A:item corte pos:0',
      ]);
      expect(fatos).toHaveLength(1);
    });

    it('o fato de falha leva o caminho da carga', async () => {
      // A pré-carga de X ainda está em andamento quando a grade troca A para Y, e falha depois: o fato é de X, e a
      // linha (realimentada) não o conta contra Y.
      const { vmix, fatos, aplicar, trocarGrade } = montar(soA(X));
      vmix.segurar(`carregar A:item ${X}`);
      expect(await terminou(aplicar('09:58'))).toBe(true);
      trocarGrade(soA(Y));
      expect(await terminou(aplicar('09:58:30'))).toBe(true); // X segue em andamento: Y espera
      vmix.retida(`carregar A:item ${X}`).rejeitar();
      await esvaziar();
      await aplicar('09:59');
      expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', caminho: X, em: h('09:59') }]);
      await aplicar('10:00');
      expect(vmix.chamadas).toEqual([
        `09:58:00 carregar A:item ${X}`,
        `09:59:00 carregar A:item ${Y}`,
        '10:00:00 noAr carregado:A:item corte pos:0',
      ]);

      // O corte que falha por 10 s também vira fato com o caminho do arquivo que não entrou.
      const corte = montar(soA(Y), { realimentar: false });
      corte.vmix.falharNoAr('carregado:A:item');
      for (const hora of ['09:58', '10:00', '10:00:10']) await corte.aplicar(hora);
      expect(corte.fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', caminho: Y, em: h('10:00:10') }]);
    });

    it('carga do caminho antigo em andamento no corte: sem corte nem carga por cima; o tick seguinte descarrega e carrega o novo', async () => {
      const { vmix, aplicar, trocarGrade } = montar(soA(X));
      vmix.segurar(`carregar A:item ${X}`);
      expect(await terminou(aplicar('09:58'))).toBe(true);
      trocarGrade(soA(Y));
      // O tick do corte não espera a carga de X (que não é mais a do segmento) nem põe X no ar.
      expect(await terminou(aplicar('10:00'))).toBe(true);
      expect(vmix.chamadas).toEqual([`09:58:00 carregar A:item ${X}`]);

      vmix.retida(`carregar A:item ${X}`).resolver();
      await esvaziar();
      await aplicar('10:00:01');
      expect(vmix.chamadas.slice(1)).toEqual([
        '10:00:01 descarregar A:item',
        `10:00:01 carregar A:item ${Y}`,
        '10:00:01 noAr carregado:A:item corte pos:0',
      ]);
    });
  });

  // Revisão final, I1: o vMix que não responde (`VmixSemResposta`) não é falha do arquivo nem do input.
  describe('vMix sem resposta', () => {
    it('corte para arquivo carregado: não conta para os 10 s; depois deles a camada de segurança é tentada em silêncio; entra na posição do relógio quando o vMix volta', async () => {
      const { vmix, fatos, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
      await aplicar('09:58'); // pré-carga de A, antes da travada
      await esvaziar();
      vmix.semRespostaEntre(h('09:59:55'), h('10:00:25'));
      for (const hora of ['10:00', '10:00:01', '10:00:10', '10:00:11', '10:00:20', '10:00:25', '10:00:26']) {
        await aplicar(hora);
      }
      expect(noAr(vmix.chamadas)).toEqual([
        '10:00:00 noAr carregado:A:item corte pos:0',
        '10:00:01 noAr carregado:A:item corte pos:0',
        '10:00:10 noAr fixo:contingencia corte pos:0',
        '10:00:10 noAr fixo:telaSeguranca corte pos:0',
        '10:00:10 noAr carregado:A:item corte pos:10000',
        '10:00:11 noAr fixo:contingencia corte pos:0',
        '10:00:11 noAr fixo:telaSeguranca corte pos:0',
        '10:00:11 noAr carregado:A:item corte pos:11000',
        '10:00:20 noAr fixo:contingencia corte pos:0',
        '10:00:20 noAr fixo:telaSeguranca corte pos:0',
        '10:00:20 noAr carregado:A:item corte pos:20000',
        // O vMix volta: a contingência entra e o arquivo logo depois, no mesmo tick.
        '10:00:25 noAr fixo:contingencia corte pos:0',
        '10:00:25 noAr carregado:A:item corte pos:25000',
      ]);
      expect(fatos).toEqual([]);
      expect(ocorrencias).toEqual([]);
    });

    it('pré-carga: descartada sem virar fato e disparada de novo no tick seguinte', async () => {
      const { vmix, fatos, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
      vmix.semRespostaEntre(h('09:58'), h('09:58:30'));
      for (const hora of ['09:58', '09:58:10', '09:58:30', '09:58:31', '10:00']) {
        await aplicar(hora);
        await esvaziar();
      }
      expect(cargasDe(vmix.chamadas, 'A:item')).toEqual([
        '09:58:00 carregar A:item C:/videos/A.mp4',
        '09:58:10 carregar A:item C:/videos/A.mp4',
        '09:58:30 carregar A:item C:/videos/A.mp4',
      ]);
      expect(fatos).toEqual([]);
      expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);
    });

    it('carga do segmento atual: sem fato e sem corte; a camada de segurança só depois de 10 s; carrega e corta quando o vMix volta', async () => {
      const { vmix, fatos, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
      vmix.semRespostaEntre(h('10:05'), h('10:05:30'));
      for (const hora of ['10:05', '10:05:15', '10:05:30']) await aplicar(hora);
      expect(cargasDe(vmix.chamadas, 'A:item')).toEqual([
        '10:05:00 carregar A:item C:/videos/A.mp4',
        '10:05:15 carregar A:item C:/videos/A.mp4',
        '10:05:30 carregar A:item C:/videos/A.mp4',
      ]);
      expect(noAr(vmix.chamadas)).toEqual([
        '10:05:15 noAr fixo:contingencia corte pos:0',
        '10:05:15 noAr fixo:telaSeguranca corte pos:0',
        '10:05:30 noAr fixo:contingencia corte pos:0',
        '10:05:30 noAr carregado:A:item corte pos:330000',
      ]);
      expect(fatos).toEqual([]);
      expect(ocorrencias).toEqual([]);
    });

    it('a regra "quase no fim" vale quando o vMix volta: contingência, sem fato', async () => {
      const { vmix, fatos, ocorrencias, aplicar } = montar(grade([gravado('A', 1, '10:00')]), { realimentar: false });
      await aplicar('09:58');
      await esvaziar();
      vmix.semRespostaEntre(h('09:59:55'), h('10:00:40'));
      for (const hora of ['10:00', '10:00:20', '10:00:40', '10:00:41']) await aplicar(hora);
      expect(noAr(vmix.chamadas)).toEqual([
        '10:00:00 noAr carregado:A:item corte pos:0',
        '10:00:20 noAr fixo:contingencia corte pos:0',
        '10:00:20 noAr fixo:telaSeguranca corte pos:0',
        '10:00:20 noAr carregado:A:item corte pos:20000',
        // A camada de segurança (10 s sem resposta) e depois a regra "quase no fim", que pede a mesma contingência
        // (no adaptador, a segunda vez é só o Play: ela já está no programa).
        '10:00:40 noAr fixo:contingencia corte pos:0',
        '10:00:40 noAr fixo:contingencia corte pos:0',
      ]);
      expect(fatos).toEqual([]);
      expect(ocorrencias).toEqual([]);
    });

    it('fonte fixa, antes de retentarArquivoMs sem resposta: sem tela de segurança e sem ocorrência; tentada de novo no tick seguinte', async () => {
      const { vmix, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
      await aplicar('10:00');
      vmix.semRespostaEntre(h('10:30'), h('10:30:01'));
      await aplicar('10:30');
      await aplicar('10:30:01');
      expect(noAr(vmix.chamadas)).toEqual([
        '10:00:00 noAr carregado:A:item corte pos:0',
        '10:30:00 noAr fixo:redeMinas corte pos:0',
        '10:30:01 noAr fixo:redeMinas corte pos:0',
      ]);
      expect(ocorrencias).toEqual([]);
    });

    it('live: sem contingência e sem liveFalhou; entra quando o vMix volta', async () => {
      const { vmix, ocorrencias, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
        iniciais: [sinal('SRT-1', true, '09:59')],
      });
      vmix.semRespostaEntre(h('10:00'), h('10:00:05'));
      await aplicar('10:00');
      await aplicar('10:00:05');
      expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr srt:SRT-1 corte pos:0', '10:00:05 noAr srt:SRT-1 corte pos:0']);
      expect(ocorrencias).toEqual([]);
    });

    it('arquivo que o vMix recusa de verdade (erro comum) segue virando fato depois de 10 s, mesmo depois de uma travada', async () => {
      const { vmix, fatos, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
      await aplicar('09:58');
      await esvaziar();
      vmix.semRespostaEntre(h('09:59:55'), h('10:00:05'));
      vmix.falharNoAr('carregado:A:item');
      for (const hora of ['10:00', '10:00:05', '10:00:14', '10:00:15']) await aplicar(hora);
      expect(noAr(vmix.chamadas)).toEqual([
        '10:00:00 noAr carregado:A:item corte pos:0',
        '10:00:05 noAr carregado:A:item corte pos:5000',
        '10:00:05 noAr fixo:contingencia corte pos:0',
        '10:00:14 noAr carregado:A:item corte pos:14000',
        '10:00:15 noAr carregado:A:item corte pos:15000',
      ]);
      expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', caminho: 'C:/videos/A.mp4', em: h('10:00:15') }]);
    });

    // Correções do Plano 2, N1: o vMix que não responde só a uma chamada não segura a camada de segurança.
    describe('vMix meio fora do ar (N1)', () => {
      const gradeGHI = () => grade([programaG(), gravado('H', 30, '12:45'), gravado('I', 10)]);

      it('corte do arquivo sempre sem resposta: contingência em retentarArquivoMs, o arquivo tentado de novo na posição do relógio', async () => {
        const { vmix, fatos, ocorrencias, aplicar } = montar(gradeGHI());
        await aplicar('12:00');
        await aplicar('12:43'); // pré-carga de H, que responde
        await esvaziar();
        vmix.semRespostaEntre(h('12:45'), h('12:45:25'), 'noAr carregado:H:item');
        for (const hora of ['12:45', '12:45:01', '12:45:09', '12:45:10', '12:45:11', '12:45:20', '12:45:25', '12:45:26']) {
          await aplicar(hora);
        }
        expect(noAr(vmix.chamadas)).toEqual([
          '12:00:00 noAr carregado:G:item corte pos:0',
          '12:45:00 noAr carregado:H:item corte pos:0',
          '12:45:01 noAr carregado:H:item corte pos:0',
          '12:45:09 noAr carregado:H:item corte pos:9000',
          '12:45:10 noAr fixo:contingencia corte pos:0',
          '12:45:10 noAr carregado:H:item corte pos:10000',
          '12:45:11 noAr carregado:H:item corte pos:11000',
          '12:45:20 noAr carregado:H:item corte pos:20000',
          '12:45:25 noAr carregado:H:item corte pos:25000',
        ]);
        expect(fatos).toEqual([]);
        expect(ocorrencias).toEqual([]);
      });

      it('carga sempre sem resposta: a contingência é tentada antes da carga no tick', async () => {
        const { vmix, fatos, ocorrencias, aplicar } = montar(gradeGHI());
        await aplicar('12:00');
        vmix.semRespostaEntre(h('12:43'), h('13:00'), 'carregar H:item');
        for (const hora of ['12:43', '12:45', '12:45:05', '12:45:10', '12:45:11']) {
          await aplicar(hora);
          await esvaziar();
        }
        expect(noAr(vmix.chamadas)).toEqual([
          '12:00:00 noAr carregado:G:item corte pos:0',
          '12:45:10 noAr fixo:contingencia corte pos:0',
        ]);
        // A carga pode travar o vMix: a contingência vai antes dela no tick.
        expect(vmix.chamadas.filter((c) => c.startsWith('12:45:10 '))).toEqual([
          '12:45:10 noAr fixo:contingencia corte pos:0',
          '12:45:10 carregar H:item C:/videos/H.mp4',
          '12:45:10 descarregar G:item',
        ]);
        // Com a contingência no ar, só a carga segue sendo tentada.
        expect(vmix.chamadas.filter((c) => c.startsWith('12:45:11 '))).toEqual(['12:45:11 carregar H:item C:/videos/H.mp4']);
        expect(fatos).toEqual([]);
        expect(ocorrencias).toEqual([]);
      });

      it('corte do arquivo e contingência sem resposta: a tela em retentarArquivoMs, uma ocorrência da contingência', async () => {
        const { vmix, fatos, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
        await aplicar('09:58'); // pré-carga de A, que responde
        await esvaziar();
        vmix.semRespostaEntre(h('10:00'), h('10:00:25'), 'noAr carregado:A:item');
        vmix.semRespostaEntre(h('10:00'), h('11:00'), 'noAr fixo:contingencia');
        for (const hora of ['10:00', '10:00:09', '10:00:10', '10:00:11', '10:00:20', '10:00:25', '10:00:26']) {
          await aplicar(hora);
        }
        expect(noAr(vmix.chamadas)).toEqual([
          '10:00:00 noAr carregado:A:item corte pos:0',
          '10:00:09 noAr carregado:A:item corte pos:9000',
          // 10 s sem resposta: a contingência, que também não responde, conta como falha dela, e a tela entra.
          '10:00:10 noAr fixo:contingencia corte pos:0',
          '10:00:10 noAr fixo:telaSeguranca corte pos:0',
          '10:00:10 noAr carregado:A:item corte pos:10000',
          // Com a tela no ar, só o arquivo segue tentado, na posição do relógio.
          '10:00:11 noAr carregado:A:item corte pos:11000',
          '10:00:20 noAr carregado:A:item corte pos:20000',
          '10:00:25 noAr carregado:A:item corte pos:25000',
        ]);
        expect(ocorrencias).toEqual([
          { tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: true, em: h('10:00:10') },
        ]);
        expect(fatos).toEqual([]);
      });

      it('Rede Minas sem resposta: a tela em retentarArquivoMs, uma ocorrência', async () => {
        const { vmix, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
        await aplicar('10:00');
        vmix.semRespostaEntre(h('10:30'), h('10:31:30'), 'noAr fixo:redeMinas');
        for (let t = h('10:30'); t <= h('10:31:40'); t += 5_000) await aplicar(hms(t));
        expect(noAr(vmix.chamadas)).toEqual([
          '10:00:00 noAr carregado:A:item corte pos:0',
          '10:30:00 noAr fixo:redeMinas corte pos:0',
          '10:30:05 noAr fixo:redeMinas corte pos:0',
          // 10 s sem resposta: conta como falha da Rede Minas, e a tela entra.
          '10:30:10 noAr fixo:redeMinas corte pos:0',
          '10:30:10 noAr fixo:telaSeguranca corte pos:0',
          // Com a tela no ar, a Rede Minas é tentada de novo a cada 30 s, sem nova ocorrência.
          '10:30:40 noAr fixo:redeMinas corte pos:0',
          '10:31:10 noAr fixo:redeMinas corte pos:0',
          '10:31:40 noAr fixo:redeMinas corte pos:0',
        ]);
        expect(ocorrencias).toEqual([
          { tipo: 'fonteFixaFalhou', papel: 'redeMinas', telaNoAr: true, em: h('10:30:10') },
        ]);
      });

      it('live sem resposta: contingência em retentarArquivoMs; a reserva da própria live fica', async () => {
        const semReserva = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
          iniciais: [sinal('SRT-1', true, '09:59')],
        });
        semReserva.vmix.semRespostaEntre(h('10:00'), h('10:00:20'), 'noAr srt:SRT-1');
        for (const hora of ['10:00', '10:00:05', '10:00:10', '10:00:11', '10:00:20']) await semReserva.aplicar(hora);
        expect(noAr(semReserva.vmix.chamadas)).toEqual([
          '10:00:00 noAr srt:SRT-1 corte pos:0',
          '10:00:05 noAr srt:SRT-1 corte pos:0',
          '10:00:10 noAr fixo:contingencia corte pos:0',
          '10:00:10 noAr srt:SRT-1 corte pos:0',
          '10:00:11 noAr srt:SRT-1 corte pos:0',
          '10:00:20 noAr srt:SRT-1 corte pos:0',
        ]);
        expect(semReserva.ocorrencias).toEqual([]);

        const comReserva = montar(grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('RB', 40) })]));
        await comReserva.aplicar('10:03'); // contingência de espera; a reserva entra às 10:05
        await comReserva.aplicar('10:05');
        comReserva.vmix.semRespostaEntre(h('10:10'), h('10:10:30'), 'noAr srt:SRT-1');
        comReserva.fatos.push(sinal('SRT-1', true, '10:09:50')); // com a reserva no ar, a live entra com 10 s de sinal
        for (const hora of ['10:10', '10:10:10', '10:10:11', '10:10:20', '10:10:30']) await comReserva.aplicar(hora);
        expect(noAr(comReserva.vmix.chamadas)).toEqual([
          '10:03:00 noAr fixo:contingencia corte pos:0',
          '10:05:00 noAr carregado:L:reserva corte pos:0',
          '10:10:00 noAr srt:SRT-1 corte pos:0',
          '10:10:10 noAr srt:SRT-1 corte pos:0',
          '10:10:11 noAr srt:SRT-1 corte pos:0',
          '10:10:20 noAr srt:SRT-1 corte pos:0',
          '10:10:30 noAr srt:SRT-1 corte pos:0',
        ]);
        expect(comReserva.ocorrencias).toEqual([]);
      });

      it('um sem resposta seguido de sucesso não deixa prazo correndo', async () => {
        const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
        await aplicar('09:58');
        await esvaziar();
        vmix.semRespostaEntre(h('10:00'), h('10:00:01'), 'noAr carregado:A:item');
        for (const hora of ['10:00', '10:00:01', '10:00:10', '10:00:11', '10:00:20']) await aplicar(hora);
        expect(noAr(vmix.chamadas)).toEqual([
          '10:00:00 noAr carregado:A:item corte pos:0',
          '10:00:01 noAr carregado:A:item corte pos:0',
        ]);
      });

      it('vMix todo fora: as tentativas falham em silêncio e o pedido entra na volta', async () => {
        const { vmix, fatos, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
        vmix.semRespostaEntre(h('09:58'), h('10:00:30'));
        vmix.semRespostaEntre(h('10:30'), h('10:30:40'));
        for (const hora of ['09:58', '10:00', '10:00:05', '10:00:10', '10:00:15', '10:00:20', '10:00:25', '10:00:30']) {
          await aplicar(hora);
          await esvaziar();
        }
        for (const hora of ['10:30', '10:30:10', '10:30:20', '10:30:30', '10:30:40']) await aplicar(hora);
        expect(noAr(vmix.chamadas)).toEqual([
          // O arquivo: a contingência e a tela são tentadas a cada tick depois de 10 s, sem resposta (sem ocorrência);
          // na volta, a contingência entra antes do arquivo.
          '10:00:10 noAr fixo:contingencia corte pos:0',
          '10:00:10 noAr fixo:telaSeguranca corte pos:0',
          '10:00:15 noAr fixo:contingencia corte pos:0',
          '10:00:15 noAr fixo:telaSeguranca corte pos:0',
          '10:00:20 noAr fixo:contingencia corte pos:0',
          '10:00:20 noAr fixo:telaSeguranca corte pos:0',
          '10:00:25 noAr fixo:contingencia corte pos:0',
          '10:00:25 noAr fixo:telaSeguranca corte pos:0',
          '10:00:30 noAr fixo:contingencia corte pos:0',
          '10:00:30 noAr carregado:A:item corte pos:30000',
          // A Rede Minas: depois de 10 s também a tela, que também não responde (sem ocorrência).
          '10:30:00 noAr fixo:redeMinas corte pos:0',
          '10:30:10 noAr fixo:redeMinas corte pos:0',
          '10:30:10 noAr fixo:telaSeguranca corte pos:0',
          '10:30:20 noAr fixo:redeMinas corte pos:0',
          '10:30:20 noAr fixo:telaSeguranca corte pos:0',
          '10:30:30 noAr fixo:redeMinas corte pos:0',
          '10:30:30 noAr fixo:telaSeguranca corte pos:0',
          '10:30:40 noAr fixo:redeMinas corte pos:0',
        ]);
        expect(cargasDe(vmix.chamadas, 'A:item')).toHaveLength(8);
        expect(fatos).toEqual([]);
        expect(ocorrencias).toEqual([]);
      });
    });
  });
});
