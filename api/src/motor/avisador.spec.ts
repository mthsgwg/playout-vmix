import { Avisador, descreverNoAr } from './avisador';
import { Ocorrencia } from './executor';
import { diaMes, hora } from './hora';
import { linhaDoTempo } from './linha-do-tempo';
import { Fato, GradeDoDia, TEMPOS_PADRAO } from './tipos';
import { falha, gravado, grade, live, reserva, sinal } from './testes/fabricas';
import { h, hms } from './testes/tempo';

const T = TEMPOS_PADRAO;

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
      { chave: 'reserva:I', em: h('13:35'), texto: '13h35 — live I não chegou → reserva de I no ar' },
    ]);
    expect(a.avaliar(l, [], h('13:36'), [])).toEqual([]);
  });

  it('live que chega depois do aviso de sem sinal avisa que chegou, uma vez (M4)', () => {
    const g = grade([live('I', 'SRT-1', '13:30', '14:30', { nome: 'Jogo' })]);
    const fatos = [sinal('SRT-1', true, '13:40'), sinal('SRT-1', false, '13:50'), sinal('SRT-1', true, '13:50:30')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('13:32'), []).map((x) => x.chave)).toEqual(['semSinal:I']);
    expect(a.avaliar(l, fatos, h('13:39:59'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('13:40'), [])).toEqual([
      { chave: `chegou:I:${h('13:40')}`, em: h('13:40'), texto: '13h40 — live Jogo chegou → Jogo no ar' },
    ]);
    expect(a.avaliar(l, fatos, h('13:41'), [])).toEqual([]);
    // Volta depois de uma queda é "voltou", não "chegou" de novo.
    expect(a.avaliar(l, fatos, h('13:50:15'), []).map((x) => x.chave)).toEqual([`caiu:I:${h('13:50:15')}`]);
    expect(a.avaliar(l, fatos, h('13:50:30'), []).map((x) => x.chave)).toEqual([`voltou:I:${h('13:50:30')}`]);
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
    const fatos = [sinal('SRT-2', true, '11:20')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    expect(a.avaliar(l, fatos, h('11:05'), []).map((x) => x.chave)).toEqual(['semSinal:L2', 'reserva:L2']);
    expect(a.avaliar(l, fatos, h('11:20'), [])).toEqual([
      { chave: `chegou:L2:${h('11:20')}`, em: h('11:20'), texto: '11h20 — live L2 chegou → L2 no ar' },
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
    expect(a.avaliar(l, fatos, h('10:30:40'), []).map((x) => x.chave)).toEqual([`voltou:L:${h('10:30:40')}`]);
    expect(a.avaliar(l, fatos, h('10:35'), [])).toEqual([]);
    expect(a.avaliar(l, fatos, h('10:40:15'), []).map((x) => x.chave)).toEqual([`caiu:L:${h('10:40:15')}`]);
    expect(a.avaliar(l, fatos, h('10:40:30'), [])).toEqual([]);
    // L é o último item: ao encerrar, a grade também termina e o resumo sai junto.
    const fim = a.avaliar(l, fatos, h('10:41'), []);
    expect(fim.map((x) => x.chave)).toEqual(['encerrada:L', 'resumo:2026-11-29']);
    expect(fim[0]).toEqual({
      chave: 'encerrada:L',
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
    expect(a.avaliar(l, fatos, h('10:30:40'), []).map((x) => x.texto)).toEqual(['10h30 — live L voltou → L no ar']);
  });

  it('volta e queda não disparam por contingência anterior ao sinal nem por contingência futura', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos: Fato[] = [sinal('SRT-1', true, '10:05'), sinal('SRT-1', false, '10:30'), sinal('SRT-1', true, '10:31')];
    const l = linhaDoTempo(g, fatos, T);
    const a = new Avisador(g, T);
    // 10:02 contingência de espera (antes de inicioNoAr): só o aviso de sem sinal, nada de queda
    expect(a.avaliar(l, fatos, h('10:02'), []).map((x) => x.chave)).toEqual(['semSinal:L']);
    // 10:05 a live chega 5 min atrasada: avisa que chegou, mas não é "voltou" (a contingência foi antes de inicioNoAr)
    expect(a.avaliar(l, fatos, h('10:05'), []).map((x) => x.chave)).toEqual([`chegou:L:${h('10:05')}`]);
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
        chave: 'falhou:C:item',
        em: h('07:58'),
        texto: '07h58 — arquivo de C falhou → contingência no ar até 09h30 (D)',
      },
    ]);
    expect(a.avaliar(l, fatos, h('07:59'), [])).toEqual([]);
  });

  it('arquivo da reserva falhou', () => {
    const g = grade([live('I', 'SRT-1', '13:30', '14:30', { reserva: reserva('R', 20) })]);
    const fatos = [falha('I', 'reserva', '13:40')];
    const l = linhaDoTempo(g, fatos, T);
    const avisos = new Avisador(g, T).avaliar(l, fatos, h('13:40'), []);
    expect(avisos).toContainEqual({
      chave: 'falhou:I:reserva',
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
      { chave: 'cortado:B', em: h('11:00'), texto: '11h00 — B foi cortado pelo horário fixo → C no ar' },
    ]);
    expect(a1.avaliar(l1, [], h('11:00:01'), [])).toEqual([]);

    const g2 = grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]);
    const l2 = linhaDoTempo(g2, [], T);
    const a2 = new Avisador(g2, T);
    expect(a2.avaliar(l2, [], h('10:59'), [])).toEqual([]);
    expect(a2.avaliar(l2, [], h('11:00'), [])).toEqual([
      {
        chave: 'pulado:B',
        em: h('11:00'),
        texto: '11h00 — B foi pulado (sem espaço antes do horário fixo) → C no ar',
      },
    ]);
  });

  it('live pulada pelo próprio limite usa o texto de pulado', () => {
    const g = grade([gravado('A', 60, '10:00'), live('L', 'SRT-1', undefined, '10:50'), gravado('C', 30, '11:00')]);
    const l = linhaDoTempo(g, [], T);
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
      { tipo: 'liveFalhou', input: 'SRT-1', em },
      { tipo: 'gravacaoFalhou', em },
    ];
    const seg = h('10:00'); // início do segmento (gravado A) em que as ocorrências aconteceram
    expect(a.avaliar(l, [], em, ocorrencias)).toEqual([
      { chave: 'gc:G1:A', em, texto: '10h10 — GC G1 não entrou (NTV-GC sem resposta) → A no ar' },
      {
        chave: `fonteFixa:contingencia:${seg}`,
        em,
        texto: '10h10 — contingência falhou → tela de segurança no ar',
      },
      { chave: `fonteFixa:redeMinas:${seg}`, em, texto: '10h10 — Rede Minas falhou → tela de segurança no ar' },
      {
        chave: `liveFalhou:SRT-1:${seg}`,
        em,
        texto: '10h10 — vMix não colocou SRT-1 no ar → contingência no ar, tentando de novo',
      },
      { chave: `gravacao:${seg}`, em, texto: '10h10 — gravação não respondeu → A no ar' },
    ]);
  });

  it('GC que não saiu do ar (I4)', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const l = linhaDoTempo(g, [], T);
    const em = h('10:10');
    const a = new Avisador(g, T);
    expect(a.avaliar(l, [], em, [{ tipo: 'gcPreso', gcPadraoId: 'G1', em }])).toEqual([
      { chave: `gcPreso:G1:${h('10:00')}`, em, texto: '10h10 — GC G1 não saiu do ar (NTV-GC sem resposta) → A no ar' },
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
        em,
        texto: '10h10 — contingência falhou e a tela de segurança também → nada confirmado no ar',
      },
      {
        chave: `fonteFixa:redeMinas:${seg}`,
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
    const oc = (hora: string): Ocorrencia[] => [{ tipo: 'liveFalhou', input: 'SRT-1', em: h(hora) }];

    expect(a.avaliar(l, [], h('10:05'), oc('10:05'))).toEqual([
      {
        chave: `liveFalhou:SRT-1:${h('10:00')}`,
        em: h('10:05'),
        texto: '10h05 — vMix não colocou SRT-1 no ar → contingência no ar, tentando de novo',
      },
    ]);
    expect(a.avaliar(l, [], h('10:06'), oc('10:06'))).toEqual([]); // mesmo trecho: deduplica
    expect(a.avaliar(l, [], h('10:40'), oc('10:40'))).toEqual([
      {
        chave: `liveFalhou:SRT-1:${h('10:30')}`,
        em: h('10:40'),
        texto: '10h40 — vMix não colocou SRT-1 no ar → contingência no ar, tentando de novo',
      },
    ]);
    expect(a.avaliar(l, [], h('11:10'), oc('11:10'))).toEqual([
      {
        chave: `liveFalhou:SRT-1:${h('11:00')}`,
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
    expect(avisos.map((x) => x.chave)).toEqual(['falhou:B:item', 'resumo:2026-11-29']);
    expect(avisos[1]).toEqual({
      chave: 'resumo:2026-11-29',
      em: h('11:00'),
      texto: '11h00 — fim da grade de 29/11: 2 itens, 1 ok, 1 com ocorrência',
    });
    expect(a.avaliar(l, fatos, h('11:01'), [])).toEqual([]);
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
  /** Como o Motor: a cada segundo de `de` a `ate`, a linha só com os fatos já observados; 'HH:MM:SS chave'. */
  function avisosPorSegundo(g: GradeDoDia, fatos: Fato[], de: string, ate: string): string[] {
    const a = new Avisador(g, T);
    const saida: string[] = [];
    for (let agora = h(de); agora <= h(ate); agora += 1000) {
      const vistos = fatos.filter((f) => f.em <= agora);
      for (const aviso of a.avaliar(linhaDoTempo(g, vistos, T), vistos, agora, [])) {
        saida.push(`${hms(aviso.em)} ${aviso.chave}`);
      }
    }
    return saida;
  }

  it('pisco dentro da paciência não gera caiu', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos = [sinal('SRT-1', true, '10:01'), sinal('SRT-1', false, '10:01:03')];
    const avisos = avisosPorSegundo(g, fatos, '09:59', '10:10');
    expect(avisos.filter((a) => a.includes('caiu:'))).toEqual([]);
    expect(avisos).toEqual(['10:02:00 semSinal:L']);
  });

  it('sem sinal aos 2 min mesmo depois de um pisco', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const fatos = [sinal('SRT-1', true, '10:00:30'), sinal('SRT-1', false, '10:00:33')];
    expect(avisosPorSegundo(g, fatos, '09:59', '10:03')).toEqual(['10:02:00 semSinal:L']);
  });

  it('chegou avisa cada chegada real', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })]);
    // Pisco às 10:03 (depois do aviso de sem sinal) e chegada de verdade às 10:20, durante a reserva.
    const fatos = [sinal('SRT-1', true, '10:03'), sinal('SRT-1', false, '10:03:03'), sinal('SRT-1', true, '10:20')];
    expect(avisosPorSegundo(g, fatos, '09:59', '10:25')).toEqual([
      '10:02:00 semSinal:L',
      `10:03:00 chegou:L:${h('10:03')}`,
      '10:05:00 reserva:L',
      `10:20:00 chegou:L:${h('10:20')}`,
    ]);
  });
});
