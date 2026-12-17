import { Aviso, Avisador, descreverNoAr } from './avisador';
import { Ocorrencia } from './executor';
import { diaMes, hora } from './hora';
import { linhaDoTempo } from './linha-do-tempo';
import { Fato, GradeDoDia, TEMPOS_PADRAO } from './tipos';
import { falha, gravado, grade, live, rede, reserva, sinal, video } from './testes/fabricas';
import { h, hms } from './testes/tempo';

const T = TEMPOS_PADRAO;

/** Como o Motor: a cada segundo de `de` a `ate`, a linha só com os fatos já observados (e o futuro projetado). */
function avisosPorSegundo(g: GradeDoDia, fatos: Fato[], de: string, ate: string): Aviso[] {
  const a = new Avisador(g, T);
  const saida: Aviso[] = [];
  for (let agora = h(de); agora <= h(ate); agora += 1000) {
    const vistos = fatos.filter((f) => f.em <= agora);
    saida.push(...a.avaliar(linhaDoTempo(g, vistos, T), vistos, agora, []));
  }
  return saida;
}

/** 'HH:MM:SS chave' de cada aviso. */
const legivel = (avisos: Aviso[]): string[] => avisos.map((a) => `${hms(a.em)} ${a.chave}`);

describe('hora e diaMes', () => {
  it('hora: HHhMM com zero à esquerda, em America/Sao_Paulo', () => {
    expect(hora(h('13:32'))).toBe('13h32');
    expect(hora(h('07:05'))).toBe('07h05');
    expect(hora(h('00:00'))).toBe('00h00');
    expect(hora(h('23:59:59'))).toBe('23h59');
    expect(hora(Date.parse('2026-11-29T16:32:00Z'))).toBe('13h32');
  });

  it('diaMes: dd/mm a partir de AAAA-MM-DD', () => {
    expect(diaMes('2026-11-29')).toBe('29/11');
    expect(diaMes('2027-01-05')).toBe('05/01');
    expect(() => diaMes('29/11/2026')).toThrow();
  });
});

describe('descreverNoAr', () => {
  it('gravado, live, reserva e Rede Minas', () => {
    const g = grade([gravado('A', 30, '10:00'), live('L', 'SRT-1', '11:00', '12:00', { reserva: reserva('R', 10) })]);
    const l = linhaDoTempo(g, [sinal('SRT-1', true, '10:59')], T);
    expect(descreverNoAr(g, l, h('09:00'))).toBe('Rede Minas no ar');
    expect(descreverNoAr(g, l, h('10:10'))).toBe('A no ar');
    expect(descreverNoAr(g, l, h('11:30'))).toBe('L no ar');

    const semSinal = linhaDoTempo(g, [], T);
    expect(descreverNoAr(g, semSinal, h('11:06'))).toBe('reserva de L no ar');
    expect(descreverNoAr(g, semSinal, h('11:20'))).toBe('contingência no ar até 12h00 (Rede Minas)');
  });

  it('contingência soma as contingências seguidas (live encerrada + sobra antes do fixo)', () => {
    // L cai 10:30 e não volta: encerrada 10:31, contingência até o fixo das 11:00 (D).
    const g = grade([live('L', 'SRT-1', '10:00', '10:45'), gravado('D', 30, '11:00')]);
    const l = linhaDoTempo(g, [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30')], T);
    expect(descreverNoAr(g, l, h('10:30:15'))).toBe('contingência no ar até 11h00 (D)');
    expect(descreverNoAr(g, l, h('10:50'))).toBe('contingência no ar até 11h00 (D)');
  });

  it('no ar, na Rede Minas do meio, diz até quando e o próximo', () => {
    const g = grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]);
    const l = linhaDoTempo(g, [], T);
    expect(descreverNoAr(g, l, h('12:00'))).toBe('Rede Minas no ar até 14h00 (B)');
    expect(descreverNoAr(g, l, h('14:40'))).toBe('Rede Minas no ar');
  });
});

describe('Avisador', () => {
  it('sem sinal: avisa aos 2 min, uma vez só, com texto exato', () => {
    const I = live('I', 'SRT-1', '13:30', '14:30');
    const g = grade([I]);
    const a = new Avisador(g, T);
    const l = linhaDoTempo(g, [], T);
    expect(a.avaliar(l, [], h('13:31:59'), [])).toEqual([]);
    expect(a.avaliar(l, [], h('13:32'), [])).toEqual([
      {
        chave: 'semSinal:I',
        tipo: 'semSinal',
        item: 'I',
        em: h('13:32'),
        texto: '13h32 — live I sem sinal há 2 min → contingência no ar até 14h30 (Rede Minas)',
      },
    ]);
    expect(a.avaliar(l, [], h('13:32:01'), [])).toEqual([]);
  });

  it('sem sinal não avisa fora da janela nem se a live já foi ao ar', () => {
    const I = live('I', 'SRT-1', '13:30', '14:30');
    const g = grade([I]);
    const noAr = linhaDoTempo(g, [sinal('SRT-1', true, '13:31')], T);
    expect(new Avisador(g, T).avaliar(noAr, [], h('13:40'), [])).toEqual([]);

    const semSinal = linhaDoTempo(g, [], T);
    expect(new Avisador(g, T).avaliar(semSinal, [], h('13:00'), [])).toEqual([]);
    const depois = new Avisador(g, T).avaliar(semSinal, [], h('14:30'), []);
    expect(depois.map((x) => x.chave)).not.toContain('semSinal:I');
  });

  it('reserva: avisa uma vez que a live não chegou', () => {
    const g = grade([live('I', 'SRT-1', '13:30', '14:30', { reserva: reserva('R', 20) })]);
    const a = new Avisador(g, T);
    const l = linhaDoTempo(g, [], T);
    expect(a.avaliar(l, [], h('13:34'), [])).toEqual([
      expect.objectContaining({ chave: 'semSinal:I' }),
    ]);
    expect(a.avaliar(l, [], h('13:35'), [])).toEqual([
      {
        chave: 'reserva:I',
        tipo: 'reserva',
        item: 'I',
        em: h('13:35'),
        texto: '13h35 — live I não chegou → reserva de I no ar',
      },
    ]);
    expect(a.avaliar(l, [], h('13:36'), [])).toEqual([]);
  });

  it('live que chega depois do aviso de sem sinal avisa que chegou, uma vez (M4)', () => {
    const g = grade([live('I', 'SRT-1', '13:30', '14:30', { nome: 'Jogo' })]);
    const fatos = [sinal('SRT-1', true, '13:40'), sinal('SRT-1', false, '13:50'), sinal('SRT-1', true, '13:50:30')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('13:32'), []).map((x) => x.chave)).toEqual(['semSinal:I']);
    // Chegou às 13:40, mas só se anuncia com a live 60 s no ar (um pisco não anuncia chegada).
    expect(a.avaliar(l, fatos, h('13:40'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('13:40:59'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('13:41'), [])).toEqual([
      {
        chave: `chegou:I:${h('13:40')}`,
        tipo: 'chegou',
        item: 'I',
        em: h('13:41'),
        texto: '13h41 — live Jogo chegou → Jogo no ar',
      },
    ]);
    expect(a.avaliar(l, fatos, h('13:41:01'), [])).toEqual([]);
    // Volta depois de uma queda é "voltou", não "chegou" de novo (e também só depois de 60 s no ar).
    expect(a.avaliar(l, fatos, h('13:50:15'), []).map((x) => x.chave)).toEqual([`caiu:I:${h('13:50:15')}`]);
    expect(a.avaliar(l, fatos, h('13:50:30'), []).map((x) => x.chave)).toEqual([]);
    expect(a.avaliar(l, fatos, h('13:51:30'), []).map((x) => x.chave)).toEqual([`voltou:I:${h('13:50:30')}`]);
  });

  it('live que chega antes de completar o tempo do aviso de sem sinal não avisa que chegou (M4)', () => {
    const g = grade([live('I', 'SRT-1', '13:30', '14:30')]);
    const fatos = [sinal('SRT-1', true, '13:31:59')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    for (const hora of ['13:31:59', '13:32', '14:00']) expect(a.avaliar(l, fatos, h(hora), [])).toEqual([]);
  });

  it('live que chega durante a reserva avisa que chegou (M4)', () => {
    const g = grade([live('L2', 'SRT-2', '11:00', '12:00', { reserva: reserva('RB', 40) })]);
    // Sinal às 11:20: com a reserva no ar, a live entra com 10 s de sinal (11:20:10).
    const fatos = [sinal('SRT-2', true, '11:20')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('11:05'), []).map((x) => x.chave)).toEqual(['semSinal:L2', 'reserva:L2']);
    expect(a.avaliar(l, fatos, h('11:20:10'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('11:21:10'), [])).toEqual([
      {
        chave: `chegou:L2:${h('11:20:10')}`,
        tipo: 'chegou',
        item: 'L2',
        em: h('11:21:10'),
        texto: '11h21 — live L2 chegou → L2 no ar',
      },
    ]);
  });

  it('queda, volta e encerramento', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos: Fato[] = [
      sinal('SRT-1', true, '09:59'),
      sinal('SRT-1', false, '10:30'),
      sinal('SRT-1', true, '10:30:40'),
      sinal('SRT-1', false, '10:40'),
    ];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);

    expect(a.avaliar(l, fatos, h('10:10'), [])).toEqual([]);

    expect(a.avaliar(l, fatos, h('10:30:15'), []).map((x) => x.chave)).toEqual([`caiu:L:${h('10:30:15')}`]);
    expect(a.avaliar(l, fatos, h('10:30:20'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('10:30:40'), []).map((x) => x.chave)).toEqual([]);
    expect(a.avaliar(l, fatos, h('10:31:40'), []).map((x) => x.chave)).toEqual([`voltou:L:${h('10:30:40')}`]);
    expect(a.avaliar(l, fatos, h('10:35'), [])).toEqual([]);
    // A segunda queda não é mais `caiu`: é a live instável (a chave leva o intervalo de 10 min desde a primeira).
    expect(a.avaliar(l, fatos, h('10:40:15'), []).map((x) => x.chave)).toEqual(['instavel:L:1']);
    expect(a.avaliar(l, fatos, h('10:40:30'), [])).toEqual([]);
    // L é o último item: ao encerrar, a grade também termina e o resumo sai junto.
    const fim = a.avaliar(l, fatos, h('10:41'), []);
    expect(fim.map((x) => x.chave)).toEqual(['encerrada:L', 'resumo:2026-11-29']);
    expect(fim[0]).toEqual({
      chave: 'encerrada:L',
      tipo: 'encerrada',
      em: h('10:41'),
      texto: '10h41 — live L encerrou antes do limite → Rede Minas no ar',
    });
    expect(a.avaliar(l, fatos, h('10:41:01'), [])).toEqual([]);
  });

  it('texto de queda e de volta', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00'), gravado('D', 30, '11:00')]);
    const fatos: Fato[] = [
      sinal('SRT-1', true, '09:59'),
      sinal('SRT-1', false, '10:30'),
      sinal('SRT-1', true, '10:30:40'),
    ];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('10:30:15'), []).map((x) => x.texto)).toEqual([
      '10h30 — live L caiu → contingência no ar até 10h30 (L)',
    ]);
    expect(a.avaliar(l, fatos, h('10:30:40'), [])).toEqual([]); // voltou só depois de 60 s no ar
    expect(a.avaliar(l, fatos, h('10:31:40'), []).map((x) => x.texto)).toEqual(['10h31 — live L voltou → L no ar']);
  });

  it('volta e queda não disparam por contingência anterior ao sinal nem por contingência futura', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos: Fato[] = [sinal('SRT-1', true, '10:05'), sinal('SRT-1', false, '10:30'), sinal('SRT-1', true, '10:31')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    // 10:02 contingência de espera (antes de inicioNoAr): só o aviso de sem sinal, nada de queda
    expect(a.avaliar(l, fatos, h('10:02'), []).map((x) => x.chave)).toEqual(['semSinal:L']);
    // 10:05 a live chega 5 min atrasada: 60 s depois avisa que chegou, mas não é "voltou" (a contingência foi antes
    // de inicioNoAr)
    expect(a.avaliar(l, fatos, h('10:05'), []).map((x) => x.chave)).toEqual([]);
    expect(a.avaliar(l, fatos, h('10:06'), []).map((x) => x.chave)).toEqual([`chegou:L:${h('10:05')}`]);
    // 10:20 live no ar com uma contingência no futuro da linha: nada
    expect(a.avaliar(l, fatos, h('10:20'), [])).toEqual([]);
  });

  it('arquivo falhou', () => {
    const g = grade([gravado('B', 30, '07:00'), gravado('C', 70, '08:00'), gravado('D', 40, '09:30')]);
    const fatos = [falha('C', 'item', '07:58')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('07:57'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('07:58'), [])).toEqual([
      {
        chave: 'falhou:C:item:C:/videos/C.mp4',
        tipo: 'falhou',
        em: h('07:58'),
        texto: '07h58 — arquivo de C falhou → contingência no ar até 09h30 (D)',
      },
    ]);
    expect(a.avaliar(l, fatos, h('07:59'), [])).toEqual([]);
  });

  it('arquivo da reserva falhou', () => {
    const g = grade([live('I', 'SRT-1', '13:30', '14:30', { reserva: reserva('R', 20) })]);
    const fatos = [falha('I', 'reserva', '13:40', 'C:/videos/R.mp4')];
    const l = linhaDoTempo(g, fatos, T);
    const avisos = new Avisador(g, T).avaliar(l, fatos, h('13:40'), []);
    expect(avisos).toContainEqual({
      chave: 'falhou:I:reserva:C:/videos/R.mp4',
      tipo: 'falhou',
      em: h('13:40'),
      texto: '13h40 — arquivo de I (reserva) falhou → contingência no ar até 14h30 (Rede Minas)',
    });
  });

  it('cortado e pulado', () => {
    const g1 = grade([gravado('A', 30, '10:00'), gravado('B', 45), gravado('C', 30, '11:00')]);
    const l1 = linhaDoTempo(g1, [], T);
    const a1 = new Avisador(g1, T);
    expect(a1.avaliar(l1, [], h('10:59:59'), [])).toEqual([]);
    expect(a1.avaliar(l1, [], h('11:00'), [])).toEqual([
      {
        chave: 'cortado:B',
        tipo: 'cortado',
        em: h('11:00'),
        texto: '11h00 — B foi cortado pelo horário fixo → C no ar',
      },
    ]);
    expect(a1.avaliar(l1, [], h('11:00:01'), [])).toEqual([]);

    const g2 = grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]);
    const l2 = linhaDoTempo(g2, [], T);
    const a2 = new Avisador(g2, T);
    expect(a2.avaliar(l2, [], h('10:59'), [])).toEqual([]);
    expect(a2.avaliar(l2, [], h('11:00'), [])).toEqual([
      {
        chave: 'pulado:B',
        tipo: 'pulado',
        em: h('11:00'),
        texto: '11h00 — B foi pulado (sem espaço antes do horário fixo) → C no ar',
      },
    ]);
  });

  it('live pulada pelo limite: texto próprio', () => {
    // A termina às 11:00; o limite de L (10:50) chegou antes de ela começar.
    const g = grade([gravado('A', 60, '10:00'), live('L', 'SRT-1', undefined, '10:50'), gravado('C', 30, '11:00')]);
    const l = linhaDoTempo(g, [], T);
    expect(l.janelas[1].desfecho).toBe('pulado');
    const avisos = new Avisador(g, T).avaliar(l, [], h('11:00'), []);
    expect(avisos.find((x) => x.chave === 'pulado:L')).toEqual({
      chave: 'pulado:L',
      tipo: 'pulado',
      em: h('11:00'),
      texto: '11h00 — live L foi pulada (o limite 10h50 chegou antes de ela começar) → C no ar',
    });
  });

  it('live pulada por falta de espaço antes do fixo (o limite é depois): mantém o texto de pulado', () => {
    const g = grade([gravado('A', 60, '10:00'), live('L', 'SRT-1', undefined, '11:30'), gravado('C', 30, '11:00')]);
    const l = linhaDoTempo(g, [], T);
    expect(l.janelas[1].desfecho).toBe('pulado');
    const avisos = new Avisador(g, T).avaliar(l, [], h('11:00'), []);
    expect(avisos.map((x) => x.texto)).toContain('11h00 — L foi pulado (sem espaço antes do horário fixo) → C no ar');
  });

  it('fim normal de live (limite, cortada por fixo) e de gravado não gera aviso', () => {
    const g = grade([
      gravado('A', 30, '10:00'),
      live('L1', 'SRT-1', '10:30', '10:50'),
      live('L2', 'SRT-2', '10:50', '12:00'),
      gravado('C', 30, '11:00'),
    ]);
    const fatos = [sinal('SRT-1', true, '10:29'), sinal('SRT-2', true, '10:49')];
    const l = linhaDoTempo(g, fatos, T);
    expect(new Avisador(g, T).avaliar(l, fatos, h('11:00'), []).map((x) => x.chave)).toEqual([]);
  });

  it('ocorrências viram avisos', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const l = linhaDoTempo(g, [], T);
    const a = new Avisador(g, T);
    const em = h('10:10');
    const ocorrencias: Ocorrencia[] = [
      { tipo: 'gcFalhou', gcPadraoId: 'G1', itemId: 'A', em },
      { tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: true, em },
      { tipo: 'fonteFixaFalhou', papel: 'redeMinas', telaNoAr: true, em },
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em },
      { tipo: 'gravacaoFalhou', em },
    ];
    const seg = h('10:00'); // início do segmento (gravado A) em que as ocorrências aconteceram
    expect(a.avaliar(l, [], em, ocorrencias)).toEqual([
      { chave: 'gc:G1:A', tipo: 'gc', em, texto: '10h10 — GC G1 não entrou (NTV-GC sem resposta) → A no ar' },
      {
        chave: `fonteFixa:contingencia:${seg}`,
        tipo: 'fonteFixa',
        em,
        texto: '10h10 — contingência falhou → tela de segurança no ar',
      },
      {
        chave: `fonteFixa:redeMinas:${seg}`,
        tipo: 'fonteFixa',
        em,
        texto: '10h10 — Rede Minas falhou → tela de segurança no ar',
      },
      {
        chave: `liveFalhou:SRT-1:${seg}`,
        tipo: 'liveFalhou',
        em,
        texto: '10h10 — vMix não colocou SRT-1 no ar → contingência no ar, tentando de novo',
      },
      { chave: `gravacao:${seg}`, tipo: 'gravacao', em, texto: '10h10 — gravação não respondeu → A no ar' },
    ]);
  });

  it('GC que não saiu do ar (I4)', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const l = linhaDoTempo(g, [], T);
    const em = h('10:10');
    const a = new Avisador(g, T);
    expect(a.avaliar(l, [], em, [{ tipo: 'gcPreso', gcPadraoId: 'G1', em }])).toEqual([
      {
        chave: `gcPreso:G1:${h('10:00')}`,
        tipo: 'gcPreso',
        em,
        texto: '10h10 — GC G1 não saiu do ar (NTV-GC sem resposta) → A no ar',
      },
    ]);
    expect(a.avaliar(l, [], h('10:11'), [{ tipo: 'gcPreso', gcPadraoId: 'G1', em: h('10:11') }])).toEqual([]);
  });

  it('fonte fixa e tela que falham: nada confirmado no ar (C1)', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const l = linhaDoTempo(g, [], T);
    const em = h('10:10');
    const seg = h('10:00');
    const ocorrencias: Ocorrencia[] = [
      { tipo: 'fonteFixaFalhou', papel: 'contingencia', telaNoAr: false, em },
      { tipo: 'fonteFixaFalhou', papel: 'redeMinas', telaNoAr: false, em },
    ];
    expect(new Avisador(g, T).avaliar(l, [], em, ocorrencias)).toEqual([
      {
        chave: `fonteFixa:contingencia:${seg}`,
        tipo: 'fonteFixaNadaNoAr',
        em,
        texto: '10h10 — contingência falhou e a tela de segurança também → nada confirmado no ar',
      },
      {
        chave: `fonteFixa:redeMinas:${seg}`,
        tipo: 'fonteFixaNadaNoAr',
        em,
        texto: '10h10 — Rede Minas falhou e a tela de segurança também → nada confirmado no ar',
      },
    ]);
  });

  it('falha recorrente avisa de novo em outro trecho, mas uma vez só dentro do mesmo', () => {
    // A 10:00–10:30, contingência 10:30–11:00, B 11:00–11:30
    const g = grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]);
    const l = linhaDoTempo(g, [], T);
    const a = new Avisador(g, T);
    const oc = (hora: string): Ocorrencia[] => [{ tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em: h(hora) }];

    expect(a.avaliar(l, [], h('10:05'), oc('10:05'))).toEqual([
      {
        chave: `liveFalhou:SRT-1:${h('10:00')}`,
        tipo: 'liveFalhou',
        em: h('10:05'),
        texto: '10h05 — vMix não colocou SRT-1 no ar → contingência no ar, tentando de novo',
      },
    ]);
    expect(a.avaliar(l, [], h('10:06'), oc('10:06'))).toEqual([]); // mesmo trecho: deduplica
    expect(a.avaliar(l, [], h('10:40'), oc('10:40'))).toEqual([
      {
        chave: `liveFalhou:SRT-1:${h('10:30')}`,
        tipo: 'liveFalhou',
        em: h('10:40'),
        texto: '10h40 — vMix não colocou SRT-1 no ar → contingência no ar, tentando de novo',
      },
    ]);
    expect(a.avaliar(l, [], h('11:10'), oc('11:10'))).toEqual([
      {
        chave: `liveFalhou:SRT-1:${h('11:00')}`,
        tipo: 'liveFalhou',
        em: h('11:10'),
        texto: '11h10 — vMix não colocou SRT-1 no ar → contingência no ar, tentando de novo',
      },
    ]);
    expect(a.avaliar(l, [], h('11:11'), oc('11:11'))).toEqual([]);
  });

  it('textos usam o nome do item, não o id', () => {
    const g = grade([
      live('I', 'SRT-1', '09:30', '09:50', { nome: 'Jogo ao vivo' }),
      gravado('E', 60, '10:00', { nome: 'Esporte' }),
      gravado('C', 30, '10:30', { nome: 'Cinema' }),
    ]);
    const l = linhaDoTempo(g, [], T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, [], h('09:32'), []).map((x) => x.texto)).toEqual([
      '09h32 — live Jogo ao vivo sem sinal há 2 min → contingência no ar até 10h00 (Esporte)',
    ]);
    expect(a.avaliar(l, [], h('10:30'), []).map((x) => x.texto)).toEqual([
      '10h30 — Esporte foi cortado pelo horário fixo → Cinema no ar',
    ]);
  });

  it('ocorrência repetida (vMix fora do ar a cada tick) avisa uma vez só', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const l = linhaDoTempo(g, [], T);
    const a = new Avisador(g, T);
    const oc = (em: number): Ocorrencia[] => [{ tipo: 'fonteFixaFalhou', papel: 'redeMinas', telaNoAr: false, em }];
    expect(a.avaliar(l, [], h('09:00:00'), oc(h('09:00:00')))).toHaveLength(1);
    expect(a.avaliar(l, [], h('09:00:01'), oc(h('09:00:01')))).toEqual([]);
    expect(a.avaliar(l, [], h('09:00:02'), [...oc(h('09:00:02')), ...oc(h('09:00:02'))])).toEqual([]);
  });

  // Plano 3: a edição da grade armada pode trocar o arquivo de um item que ainda não começou.
  describe('arquivo trocado pela edição da grade', () => {
    /** A fixo 10:00 de 20 min e B em seguida (10:20), de 30 min, com o arquivo `caminho`; C fixo 11:00. */
    const comB = (caminho: string) =>
      grade([
        gravado('A', 20, '10:00'),
        gravado('B', 30, undefined, { arquivo: { caminho, duracaoMs: 30 * 60_000 } }),
        gravado('C', 30, '11:00'),
      ]);
    const X = 'C:/videos/X.mp4';
    const Y = 'C:/videos/Y.mp4';

    it('arquivo novo que também falha avisa de novo', () => {
      const a = new Avisador(comB(X), T);
      const fatos = [falha('B', 'item', '10:18', X)];
      expect(a.avaliar(linhaDoTempo(comB(X), fatos, T), fatos, h('10:18'), []).map((x) => x.chave)).toEqual([
        `falhou:B:item:${X}`,
      ]);

      a.trocarGrade(comB(Y));
      fatos.push(falha('B', 'item', '10:19', Y));
      expect(a.avaliar(linhaDoTempo(comB(Y), fatos, T), fatos, h('10:19'), [])).toEqual([
        {
          chave: `falhou:B:item:${Y}`,
          tipo: 'falhou',
          em: h('10:19'),
          texto: '10h19 — arquivo de B falhou → A no ar',
        },
      ]);
    });

    it('falha de um caminho que o item já não usa não avisa', () => {
      // A pré-carga de X ainda estava em andamento quando a edição trocou B para Y, e falha depois: B (com Y) está bem.
      const a = new Avisador(comB(X), T);
      a.trocarGrade(comB(Y));
      const fatos = [falha('B', 'item', '10:19', X)];
      expect(a.avaliar(linhaDoTempo(comB(Y), fatos, T), fatos, h('10:19'), [])).toEqual([]);

      // Nem de um item que a edição tirou da grade.
      const semB = grade([gravado('A', 20, '10:00'), gravado('C', 30, '11:00')]);
      const b = new Avisador(comB(X), T);
      b.trocarGrade(semB);
      expect(b.avaliar(linhaDoTempo(semB, fatos, T), fatos, h('10:19'), [])).toEqual([]);
    });
  });

  it('duas ocorrências iguais na mesma chamada geram um aviso só', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const l = linhaDoTempo(g, [], T);
    const oc: Ocorrencia = { tipo: 'gravacaoFalhou', em: h('09:00') };
    expect(new Avisador(g, T).avaliar(l, [], h('09:00'), [oc, oc])).toHaveLength(1);
  });

  it('resumo no fim da grade', () => {
    const g = grade([gravado('A', 30, '10:00'), gravado('B', 30, '10:30')]);
    const fatos = [falha('B', 'item', '10:45')]; // B falha: a grade termina às 10:45
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('10:44'), [])).toEqual([]);
    const avisos = a.avaliar(l, fatos, h('11:00'), []);
    expect(avisos.map((x) => x.chave)).toEqual(['falhou:B:item:C:/videos/B.mp4', 'resumo:2026-11-29']);
    expect(avisos[1]).toEqual({
      chave: 'resumo:2026-11-29',
      tipo: 'resumo',
      em: h('11:00'),
      texto: '11h00 — fim da grade de 29/11: 2 itens, 1 ok, 1 com ocorrência',
    });
    expect(a.avaliar(l, fatos, h('11:01'), [])).toEqual([]);
  });

  it('resumo com 1 item no singular', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const l = linhaDoTempo(g, [], T);
    const resumo = new Avisador(g, T).avaliar(l, [], h('10:30'), []).find((x) => x.chave.startsWith('resumo:'));
    expect(resumo?.texto).toContain(': 1 item, ');
    expect(resumo?.texto).toBe('10h30 — fim da grade de 29/11: 1 item, 1 ok, 0 com ocorrência');
  });

  it('resumo conta ok, limite e encerrada como ok', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '10:40'), live('M', 'SRT-2', '10:40', '11:00')]);
    const fatos = [sinal('SRT-1', true, '09:59'), sinal('SRT-2', true, '10:39'), sinal('SRT-2', false, '10:50')];
    const l = linhaDoTempo(g, fatos, T);
    expect(l.janelas.map((j) => j.desfecho)).toEqual(['limite', 'encerrada']);
    const resumo = new Avisador(g, T).avaliar(l, fatos, h('11:00'), []).find((x) => x.chave.startsWith('resumo:'));
    expect(resumo?.texto).toBe('11h00 — fim da grade de 29/11: 2 itens, 2 ok, 0 com ocorrência');
  });

  it('resumo: live cortada pelo fixo é ok; gravado cortado pelo fixo é ocorrência', () => {
    const gLive = grade([live('L', 'SRT-1', '10:00', '12:00'), gravado('C', 30, '11:00')]);
    const fatos = [sinal('SRT-1', true, '09:59')];
    const lLive = linhaDoTempo(gLive, fatos, T);
    expect(lLive.janelas.map((j) => j.desfecho)).toEqual(['cortadoPorFixo', 'ok']);
    const resumoLive = new Avisador(gLive, T).avaliar(lLive, fatos, h('11:30'), []);
    expect(resumoLive.map((x) => x.chave)).toEqual(['resumo:2026-11-29']); // live cortada: sem aviso próprio
    expect(resumoLive[0].texto).toBe('11h30 — fim da grade de 29/11: 2 itens, 2 ok, 0 com ocorrência');

    const gGrav = grade([gravado('A', 30, '10:00'), gravado('B', 45), gravado('C', 30, '11:00')]);
    const lGrav = linhaDoTempo(gGrav, [], T);
    const resumoGrav = new Avisador(gGrav, T).avaliar(lGrav, [], h('11:30'), []).find((x) => x.chave.startsWith('resumo:'));
    expect(resumoGrav?.texto).toBe('11h30 — fim da grade de 29/11: 3 itens, 2 ok, 1 com ocorrência');
  });

  it('o resumo não sai antes do fim da última janela', () => {
    const g = grade([gravado('A', 30, '10:00'), gravado('B', 30, '10:30')]);
    const l = linhaDoTempo(g, [], T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, [], h('10:59:59'), [])).toEqual([]);
    expect(a.avaliar(l, [], h('11:00'), []).map((x) => x.chave)).toEqual(['resumo:2026-11-29']);
  });
});

describe('Avisador — paciência do início (§6.5)', () => {
  it('pisco dentro da paciência não gera caiu', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos = [sinal('SRT-1', true, '10:01'), sinal('SRT-1', false, '10:01:03')];
    const avisos = legivel(avisosPorSegundo(g, fatos, '09:59', '10:10'));
    expect(avisos.filter((a) => a.includes('caiu:'))).toEqual([]);
    expect(avisos).toEqual(['10:02:00 semSinal:L']);
  });

  it('sem sinal aos 2 min mesmo depois de um pisco', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos = [sinal('SRT-1', true, '10:00:30'), sinal('SRT-1', false, '10:00:33')];
    expect(legivel(avisosPorSegundo(g, fatos, '09:59', '10:03'))).toEqual(['10:02:00 semSinal:L']);
  });

  it('chegou avisa cada chegada real', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })]);
    // Pisco às 10:03 (depois do aviso de sem sinal) e chegada de verdade às 10:20, durante a reserva: o pisco não
    // anuncia chegada (a live não ficou 60 s no ar), a chegada de verdade entra com 10 s de sinal (10:20:10) e anuncia
    // 60 s depois de entrar.
    const fatos = [sinal('SRT-1', true, '10:03'), sinal('SRT-1', false, '10:03:03'), sinal('SRT-1', true, '10:20')];
    expect(legivel(avisosPorSegundo(g, fatos, '09:59', '10:25'))).toEqual([
      '10:02:00 semSinal:L',
      '10:05:00 reserva:L',
      `10:21:10 chegou:L:${h('10:20:10')}`,
    ]);
  });

  it('pisco depois da paciência não avisa que caiu, voltou, chegou nem encerrou (decisão de 2026-12-08)', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    // Pisco de 3 s às 10:06 (com a contingência no ar) e chegada de verdade às 10:08: só ela avisa.
    const fatos = [sinal('SRT-1', true, '10:06'), sinal('SRT-1', false, '10:06:03'), sinal('SRT-1', true, '10:08')];
    expect(legivel(avisosPorSegundo(g, fatos, '09:59', '10:10'))).toEqual([
      '10:02:00 semSinal:L',
      `10:09:00 chegou:L:${h('10:08')}`,
    ]);
  });

  it('pisco com a reserva no ar não avisa nada da live (decisão de 2026-12-08)', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })]);
    const fatos = [sinal('SRT-1', true, '10:06'), sinal('SRT-1', false, '10:06:02')];
    expect(legivel(avisosPorSegundo(g, fatos, '09:59', '10:10'))).toEqual(['10:02:00 semSinal:L', '10:05:00 reserva:L']);
  });
});

describe('Avisador — live instável e volta estável (§6.5, §7.2)', () => {
  it('live instável: um caiu e no máximo um instável a cada 10 min', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    // Depois da paciência: queda de 20 s a cada 60 s, de 10:10 a 10:40.
    const fatos: Fato[] = [sinal('SRT-1', true, '09:59')];
    for (let minuto = 10; minuto <= 40; minuto++) {
      const ini = `10:${minuto}`;
      fatos.push(sinal('SRT-1', false, ini), sinal('SRT-1', true, `${ini}:20`));
    }

    const avisos = avisosPorSegundo(g, fatos, '10:00', '10:41');
    const quedas = avisos.filter((a) => a.chave.startsWith('caiu:L:'));
    const instaveis = avisos.filter((a) => a.chave.startsWith('instavel:L:'));
    expect(quedas.map((a) => a.chave)).toEqual([`caiu:L:${h('10:10:15')}`]);
    expect(instaveis.length).toBeLessThanOrEqual(4);
    expect(instaveis[0].texto.startsWith('10h11 — live L instável: 2 quedas desde 10h10 →')).toBe(true);
    // Um por intervalo de 10 min desde a 1ª queda (10:10:15): a 1ª queda de cada intervalo dá o total até ali.
    expect(legivel(instaveis)).toEqual([
      '10:11:15 instavel:L:0',
      '10:20:15 instavel:L:1',
      '10:30:15 instavel:L:2',
      '10:40:15 instavel:L:3',
    ]);
    expect(instaveis.map((a) => a.texto)).toEqual([
      '10h11 — live L instável: 2 quedas desde 10h10 → contingência no ar até 10h12 (Rede Minas)',
      '10h20 — live L instável: 11 quedas desde 10h10 → contingência no ar até 10h21 (Rede Minas)',
      '10h30 — live L instável: 21 quedas desde 10h10 → contingência no ar até 10h31 (Rede Minas)',
      '10h40 — live L instável: 31 quedas desde 10h10 → contingência no ar até 10h41 (Rede Minas)',
    ]);
    // Nenhum "voltou" no meio da instabilidade: a live nunca ficou 60 s no ar.
    expect(avisos.filter((a) => a.chave.startsWith('voltou:'))).toEqual([]);
  });

  it('uma queda que cruza a fronteira do intervalo não repete o aviso instável', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    // 1ª queda a partir de 10:10:15; a 2ª começa 10:19:55 e dura até depois de 10:20:15 (o intervalo seguinte).
    const fatos = [
      sinal('SRT-1', true, '09:59'),
      sinal('SRT-1', false, '10:10'),
      sinal('SRT-1', true, '10:10:20'),
      sinal('SRT-1', false, '10:19:40'),
      sinal('SRT-1', true, '10:20:30'),
    ];
    const avisos = avisosPorSegundo(g, fatos, '10:10', '10:21');
    expect(legivel(avisos)).toEqual([
      `10:10:15 caiu:L:${h('10:10:15')}`,
      `10:11:20 voltou:L:${h('10:10:20')}`,
      '10:19:55 instavel:L:0', // e nada às 10:20:15, quando o intervalo seguinte começa dentro da mesma queda
    ]);
  });

  it('voltou só depois de 60 s estável', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos = [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30'), sinal('SRT-1', true, '10:30:40')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('10:30:15'), []).map((x) => x.chave)).toEqual([`caiu:L:${h('10:30:15')}`]);
    expect(a.avaliar(l, fatos, h('10:30:40'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('10:31:39'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('10:31:40'), [])).toEqual([
      {
        chave: `voltou:L:${h('10:30:40')}`,
        tipo: 'voltou',
        item: 'L',
        em: h('10:31:40'),
        texto: '10h31 — live L voltou → L no ar',
      },
    ]);
    expect(a.avaliar(l, fatos, h('10:31:41'), [])).toEqual([]);
  });

  it('live que volta e cai antes de 60 s não avisa voltou', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00'), gravado('D', 30, '11:00')]);
    // Volta às 10:30:40 e some de novo às 10:31:00 (sem voltar): encerrada às 10:32.
    const fatos = [
      sinal('SRT-1', true, '09:59'),
      sinal('SRT-1', false, '10:30'),
      sinal('SRT-1', true, '10:30:40'),
      sinal('SRT-1', false, '10:31'),
    ];
    const avisos = avisosPorSegundo(g, fatos, '10:29', '10:40');
    expect(avisos.filter((a) => a.chave.startsWith('voltou:'))).toEqual([]);
    expect(legivel(avisos)).toEqual([
      `10:30:15 caiu:L:${h('10:30:15')}`,
      '10:31:15 instavel:L:0',
      '10:32:00 encerrada:L',
    ]);
    expect(avisos[1].texto).toBe('10h31 — live L instável: 2 quedas desde 10h30 → contingência no ar até 11h00 (D)');
  });

  it('com a live que volta e cai, o voltou sai só na volta que fica 60 s', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos = [
      sinal('SRT-1', true, '09:59'),
      sinal('SRT-1', false, '10:30'),
      sinal('SRT-1', true, '10:30:40'),
      sinal('SRT-1', false, '10:31'),
      sinal('SRT-1', true, '10:31:40'),
    ];
    expect(legivel(avisosPorSegundo(g, fatos, '10:29', '10:35'))).toEqual([
      `10:30:15 caiu:L:${h('10:30:15')}`,
      '10:31:15 instavel:L:0',
      `10:32:40 voltou:L:${h('10:31:40')}`,
    ]);
  });

  it('o nome da live (não o id) aparece nos avisos de instável', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00', { nome: 'Jogo ao vivo' })]);
    const fatos = [
      sinal('SRT-1', true, '09:59'),
      sinal('SRT-1', false, '10:30'),
      sinal('SRT-1', true, '10:30:20'),
      sinal('SRT-1', false, '10:31'),
    ];
    const textos = avisosPorSegundo(g, fatos, '10:29', '10:32').map((a) => a.texto);
    expect(textos[1]).toBe(
      '10h31 — live Jogo ao vivo instável: 2 quedas desde 10h30 → contingência no ar até 10h32 (Rede Minas)',
    );
  });

  it('chegou só depois de 60 s no ar: pisco não anuncia chegada', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    // Chega às 10:03, some 30 s depois (pisco dentro da paciência: volta a esperar) e chega de vez às 10:03:50.
    const fatos = [sinal('SRT-1', true, '10:03'), sinal('SRT-1', false, '10:03:30'), sinal('SRT-1', true, '10:03:50')];
    const avisos = avisosPorSegundo(g, fatos, '09:59', '10:06');
    expect(legivel(avisos)).toEqual(['10:02:00 semSinal:L', `10:04:50 chegou:L:${h('10:03:50')}`]);
    expect(avisos[1].texto).toBe('10h04 — live L chegou → L no ar');
  });

  it('chegou não sai se a live cai antes de ficar 60 s no ar', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00'), gravado('D', 30, '11:00')]);
    // Chega às 10:10 (depois da paciência) e cai 30 s depois, sem voltar.
    const fatos = [sinal('SRT-1', true, '10:10'), sinal('SRT-1', false, '10:10:30')];
    const avisos = legivel(avisosPorSegundo(g, fatos, '09:59', '10:15'));
    expect(avisos.filter((a) => a.includes('chegou:'))).toEqual([]);
  });

  it('chegou não sai na volta de uma queda dentro dos primeiros 60 s: quem avisa é o voltou', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    // Chega às 10:10, cai 10:10:30 (contingência 10:10:45), volta 10:11:00: 60 s depois de chegar, mas só 0 s estável.
    const fatos = [sinal('SRT-1', true, '10:10'), sinal('SRT-1', false, '10:10:30'), sinal('SRT-1', true, '10:11')];
    const avisos = avisosPorSegundo(g, fatos, '09:59', '10:13');
    expect(avisos.filter((a) => a.chave.startsWith('chegou:'))).toEqual([]);
    expect(legivel(avisos.filter((a) => a.chave.startsWith('voltou:')))).toEqual([`10:12:00 voltou:L:${h('10:11')}`]);
  });
});

describe('Avisador — semSinal e reserva com a live que já esteve no ar', () => {
  it('semSinal não sai com a live ainda no ar (os 15 s de imagem parada): sai quando ela deixa o ar', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    // No ar às 10:00:30; o sinal some às 10:01:55 (dentro da paciência): imagem parada até 10:02:10, e só então a contingência.
    const fatos = [sinal('SRT-1', true, '10:00:30'), sinal('SRT-1', false, '10:01:55')];
    const l = linhaDoTempo(g, fatos, T);
    // A projeção já tem `inicioNoAr = null` (a queda é dentro da paciência), mas a live ainda está no ar.
    expect(l.janelas[0].inicioNoAr).toBeNull();
    expect(descreverNoAr(g, l, h('10:02:05'))).toBe('L no ar');

    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('10:02:00'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('10:02:09'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('10:02:10'), [])).toEqual([
      {
        chave: 'semSinal:L',
        tipo: 'semSinal',
        item: 'L',
        em: h('10:02:10'),
        texto: '10h02 — live L sem sinal há 2 min → contingência no ar até 11h00 (Rede Minas)',
      },
    ]);
  });

  it('reserva depois de uma live que caiu no começo e não voltou', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00', { nome: 'Jogo', reserva: reserva('R', 30) })]);
    // A queda é dentro da paciência (10:04:55) e vence só às 10:05:10, depois dela: a reserva entra na hora.
    const tardia = [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:04:55')];
    const avisos = avisosPorSegundo(g, tardia, '10:04', '10:06');
    expect(legivel(avisos)).toEqual(['10:05:10 semSinal:L', '10:05:10 reserva:L']);
    expect(avisos[1].texto).toBe('10h05 — live Jogo caiu no começo e não voltou → reserva de Jogo no ar');

    // A queda vence antes do fim da paciência (contingência 10:01:15) e a live não volta: a reserva entra às 10:05.
    const cedo = [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:01')];
    const reservaCedo = avisosPorSegundo(g, cedo, '10:00', '10:06').find((a) => a.chave === 'reserva:L');
    expect(reservaCedo).toEqual({
      chave: 'reserva:L',
      tipo: 'reserva',
      item: 'L',
      em: h('10:05'),
      texto: '10h05 — live Jogo caiu no começo e não voltou → reserva de Jogo no ar',
    });
  });

  it('reserva de uma live que nunca chegou segue "não chegou"', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 30) })]);
    const reservaAviso = avisosPorSegundo(g, [], '10:04', '10:06').find((a) => a.chave === 'reserva:L');
    expect(reservaAviso?.texto).toBe('10h05 — live L não chegou → reserva de L no ar');
  });
});

describe('Avisador — semSinal com a live que espera o fim do vídeo da contingência', () => {
  const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
  // O vídeo da vez da contingência roda de 10:01:10 a 10:02:10; o sinal chega às 10:01:40, e a live entra no fim dele.
  const VIDEO = video('10:01:10', '10:02:10', '10:01:11');
  const semSinal = (avisos: Aviso[]) => legivel(avisos.filter((a) => a.chave.startsWith('semSinal:')));

  it('com o sinal presente, a live só espera o fim do vídeo: nenhum "sem sinal"', () => {
    const fatos = [VIDEO, sinal('SRT-1', true, '10:01:40')];
    expect(linhaDoTempo(g, fatos, T).janelas[0].inicioNoAr).toBe(h('10:02:10') - T.antecipacaoSaidaMs);
    expect(semSinal(avisosPorSegundo(g, fatos, '09:59', '10:04'))).toEqual([]);
  });

  it('o sinal que some antes do fim do vídeo: o aviso sai quando ele some', () => {
    const fatos = [VIDEO, sinal('SRT-1', true, '10:01:40'), sinal('SRT-1', false, '10:02:05')];
    expect(semSinal(avisosPorSegundo(g, fatos, '09:59', '10:04'))).toEqual(['10:02:05 semSinal:L']);
  });
});

describe('Avisador — liveFalhou diz o que está no ar', () => {
  const g = grade([live('L', 'SRT-1', '10:00', '11:00', { nome: 'Jogo ao vivo' })]);
  const fatos = [sinal('SRT-1', true, '09:59')];
  const em = h('10:00:05');

  function textoDe(noAr: Extract<Ocorrencia, { tipo: 'liveFalhou' }>['noAr']): string {
    const avisos = new Avisador(g, T).avaliar(linhaDoTempo(g, fatos, T), fatos, em, [
      { tipo: 'liveFalhou', input: 'SRT-1', noAr, em },
    ]);
    expect(avisos).toHaveLength(1);
    expect(avisos[0].chave).toBe(`liveFalhou:SRT-1:${h('10:00')}`);
    return avisos[0].texto;
  }

  it('mostra o nome da live (não a key do input) quando o segmento atual é a live daquele input', () => {
    expect(textoDe('contingencia')).toBe(
      '10h00 — vMix não colocou Jogo ao vivo no ar → contingência no ar, tentando de novo',
    );
    const gId = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const [aviso] = new Avisador(gId, T).avaliar(linhaDoTempo(gId, fatos, T), fatos, em, [
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'contingencia', em },
    ]);
    expect(aviso.texto).toContain('não colocou L no ar');
  });

  it('texto pelo que o executor deixou no ar: reserva, contingência, tela de segurança ou nada confirmado', () => {
    expect(textoDe('reserva')).toBe(
      '10h00 — vMix não colocou Jogo ao vivo no ar → reserva de Jogo ao vivo no ar, tentando de novo',
    );
    expect(textoDe('contingencia')).toBe(
      '10h00 — vMix não colocou Jogo ao vivo no ar → contingência no ar, tentando de novo',
    );
    expect(textoDe('telaSeguranca')).toBe(
      '10h00 — vMix não colocou Jogo ao vivo no ar → tela de segurança no ar, tentando de novo',
    );
    expect(textoDe('nada')).toBe(
      '10h00 — vMix não colocou Jogo ao vivo no ar → nada confirmado no ar, tentando de novo',
    );
  });

  it('sem a live no segmento atual, usa o input', () => {
    const gGravado = grade([gravado('A', 30, '10:00')]);
    const [aviso] = new Avisador(gGravado, T).avaliar(linhaDoTempo(gGravado, [], T), [], em, [
      { tipo: 'liveFalhou', input: 'SRT-1', noAr: 'telaSeguranca', em },
    ]);
    expect(aviso.texto).toBe('10h00 — vMix não colocou SRT-1 no ar → tela de segurança no ar, tentando de novo');
  });
});

describe('Avisador — o tipo de cada aviso (para a central)', () => {
  it('cada aviso leva o tipo; os de live levam o item', () => {
    const I = live('I', 'SRT-1', '13:30', '14:30');
    const g = grade([I]);
    const a = new Avisador(g, T);
    const l = linhaDoTempo(g, [], T);
    expect(a.avaliar(l, [], h('13:32'), [])).toEqual([
      {
        chave: 'semSinal:I',
        tipo: 'semSinal',
        item: 'I',
        em: h('13:32'),
        texto: '13h32 — live I sem sinal há 2 min → contingência no ar até 14h30 (Rede Minas)',
      },
    ]);
  });

  it('caiu e instavel levam o item da live', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos = [
      sinal('SRT-1', true, '09:59'),
      sinal('SRT-1', false, '10:30'),
      sinal('SRT-1', true, '10:30:40'),
      sinal('SRT-1', false, '10:40'),
    ];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('10:30:15'), [])).toEqual([expect.objectContaining({ tipo: 'caiu', item: 'L' })]);
    expect(a.avaliar(l, fatos, h('10:40:15'), [])).toEqual([expect.objectContaining({ tipo: 'instavel', item: 'L' })]);
  });

  it.each([
    ['reserva', 'liveFalhou'],
    ['contingencia', 'liveFalhou'],
    ['telaSeguranca', 'liveFalhou'],
    ['nada', 'liveFalhouNadaNoAr'],
  ] as const)('liveFalhou com %s no ar é do tipo %s', (noAr, tipo) => {
    const g = grade([gravado('A', 30, '10:00')]);
    const em = h('10:10');
    const [aviso, ...outros] = new Avisador(g, T).avaliar(linhaDoTempo(g, [], T), [], em, [
      { tipo: 'liveFalhou', input: 'SRT-1', noAr, em },
    ]);
    expect(outros).toEqual([]);
    expect(aviso.tipo).toBe(tipo);
    expect(aviso).not.toHaveProperty('item');
  });

  it.each([
    ['redeMinas', true, 'fonteFixa'],
    ['contingencia', true, 'fonteFixa'],
    ['redeMinas', false, 'fonteFixaNadaNoAr'],
    ['contingencia', false, 'fonteFixaNadaNoAr'],
  ] as const)('fonteFixa de %s com a tela de segurança no ar = %s é do tipo %s', (papel, telaNoAr, tipo) => {
    const g = grade([gravado('A', 30, '10:00')]);
    const em = h('10:10');
    const [aviso, ...outros] = new Avisador(g, T).avaliar(linhaDoTempo(g, [], T), [], em, [
      { tipo: 'fonteFixaFalhou', papel, telaNoAr, em },
    ]);
    expect(outros).toEqual([]);
    expect(aviso.tipo).toBe(tipo);
    expect(aviso).not.toHaveProperty('item');
  });

  it('encerrada, resumo, falhou, cortado, pulado, gc, gcPreso e gravacao levam o tipo e não levam item', () => {
    const porTipo = (avisos: Aviso[]): Record<string, Aviso> => Object.fromEntries(avisos.map((a) => [a.tipo, a]));

    // Live que cai e não volta: encerrada, e como é o último item o resumo sai junto.
    const gLive = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatosLive = [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:40')];
    const aLive = new Avisador(gLive, T);
    const fimDaLive = aLive.avaliar(linhaDoTempo(gLive, fatosLive, T), fatosLive, h('10:41'), []);

    // Gravado cortado pelo fixo e item pulado por falta de espaço; arquivo que falhou.
    const gCortado = grade([gravado('A', 30, '10:00'), gravado('B', 45), gravado('C', 30, '11:00')]);
    const gPulado = grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]);
    const gArquivo = grade([gravado('A', 30, '10:00')]);
    const fatosArquivo = [falha('A', 'item', '10:05')];
    const cortado = new Avisador(gCortado, T).avaliar(linhaDoTempo(gCortado, [], T), [], h('11:00'), []);
    const pulado = new Avisador(gPulado, T).avaliar(linhaDoTempo(gPulado, [], T), [], h('11:00'), []);
    const falhou = new Avisador(gArquivo, T).avaliar(
      linhaDoTempo(gArquivo, fatosArquivo, T),
      fatosArquivo,
      h('10:05'),
      [],
    );

    // GC que não entrou, GC preso e gravação que não respondeu.
    const em = h('10:10');
    const dasOcorrencias = new Avisador(gArquivo, T).avaliar(linhaDoTempo(gArquivo, [], T), [], em, [
      { tipo: 'gcFalhou', gcPadraoId: 'G1', itemId: 'A', em },
      { tipo: 'gcPreso', gcPadraoId: 'G1', em },
      { tipo: 'gravacaoFalhou', em },
    ]);

    const todos = {
      ...porTipo(fimDaLive),
      ...porTipo(cortado),
      ...porTipo(pulado),
      ...porTipo(falhou),
      ...porTipo(dasOcorrencias),
    };
    expect(Object.keys(todos).sort()).toEqual(
      ['cortado', 'encerrada', 'falhou', 'gc', 'gcPreso', 'gravacao', 'pulado', 'resumo'].sort(),
    );
    for (const aviso of Object.values(todos)) expect(aviso).not.toHaveProperty('item');
  });
});
