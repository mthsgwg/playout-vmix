import { Motor } from './motor';
import { GradeDoDia, Instante } from './tipos';
import { gravado, grade, live, programaG, rede, reserva } from './testes/fabricas';
import { AvisosFalsos, GcFalso, VmixFalso } from './testes/portas-falsas';
import { simular } from './testes/simulador';
import { h, hms } from './testes/tempo';

jest.setTimeout(60_000);

function montar(g: GradeDoDia) {
  const vmix = new VmixFalso();
  const gc = new GcFalso();
  const avisos = new AvisosFalsos();
  const motor = new Motor(g, { vmix, gc, avisos });
  return { vmix, gc, avisos, motor };
}

const noAr = (chamadas: string[]) => chamadas.filter((c) => c.includes(' noAr '));
const gravacao = (chamadas: string[]) => chamadas.filter((c) => c.includes('gravacao'));
const registroLegivel = (motor: Motor, agora: Instante) =>
  motor.registro(agora).map((r) => `${r.itemId} ${hms(r.realInicio)}-${hms(r.realFim)} ${r.desfecho}`);
const segmentosLegiveis = (motor: Motor) =>
  motor.linha().segmentos.map((s) => `${hms(s.inicio)}-${hms(s.fim)} ${s.fonte.tipo}`);

describe('fim de semana simulado (passos de 250 ms)', () => {
  it('sábado: gravados, arquivo que falha, gravação e gravado cortado pelo fixo', async () => {
    const sab = (hora: string) => `2026-11-28 ${hora}`;
    const g = grade(
      [
        gravado('A', 50, sab('06:00')),
        gravado('B', 30),
        gravado('C', 70, sab('08:00')),
        gravado('D', 40, sab('09:30'), { gravar: true }),
        gravado('E', 60),
        gravado('F', 30, sab('11:00')),
      ],
      [],
      '2026-11-28',
    );
    const { vmix, gc, avisos, motor } = montar(g);
    vmix.falharCarregar('C:/videos/C.mp4');

    await simular({ motor, relogios: [vmix, gc], de: h(sab('05:55')), ate: h(sab('11:35')), passoMs: 250, sinais: [] });

    expect(noAr(vmix.chamadas)).toEqual([
      '06:00:00 noAr carregado:A:item corte pos:0',
      '06:50:00 noAr carregado:B:item corte pos:0',
      '07:20:00 noAr fixo:contingencia corte pos:0',
      '09:30:00 noAr carregado:D:item corte pos:0',
      '10:10:00 noAr carregado:E:item corte pos:0',
      '11:00:00 noAr carregado:F:item corte pos:0',
      '11:30:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(gravacao(vmix.chamadas)).toEqual(['09:30:00 gravacao iniciar', '10:10:00 gravacao parar']);
    expect(gc.chamadas).toEqual([]);
    expect(registroLegivel(motor, h(sab('11:35')))).toEqual([
      'A 06:00:00-06:50:00 ok',
      'B 06:50:00-07:20:00 ok',
      'C 08:00:00-08:00:00 falhou',
      'D 09:30:00-10:10:00 ok',
      'E 10:10:00-11:00:00 cortadoPorFixo',
      'F 11:00:00-11:30:00 ok',
    ]);
    expect(avisos.avisos.map((a) => a.texto)).toEqual([
      '07h58 — arquivo de C falhou → contingência no ar até 09h30 (D)',
      '11h00 — E foi cortado pelo horário fixo → F no ar',
      '11h30 — fim da grade de 28/11: 6 itens, 4 ok, 2 com ocorrência',
    ]);
  });

  it('domingo: lives seguidas, queda, reserva, live que não chega e GCs', async () => {
    const g = grade([
      live('L1', 'SRT-1', '10:00', '11:00', { gravar: true }),
      live('L2', 'SRT-2', '11:00', '12:00', { reserva: reserva('RB', 40) }),
      programaG(),
      gravado('H', 30),
      live('I', 'SRT-1', '13:30', '14:30'),
    ]);
    const { vmix, gc, avisos, motor } = montar(g);

    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('09:55'),
      ate: h('14:35'),
      passoMs: 250,
      sinais: [
        ['SRT-1', true, '09:59'],
        ['SRT-1', false, '10:48'],
        ['SRT-2', true, '11:20'],
        ['SRT-2', false, '12:10'],
      ],
    });

    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr srt:SRT-1 corte pos:0',
      '10:48:15 noAr fixo:contingencia corte pos:0',
      '11:05:00 noAr carregado:L2:reserva corte pos:0',
      '11:20:10 noAr srt:SRT-2 corte pos:0',
      '12:00:00 noAr carregado:G:item corte pos:0',
      '12:45:00 noAr carregado:H:item corte pos:0',
      '13:15:00 noAr fixo:contingencia corte pos:0',
      '14:30:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(gravacao(vmix.chamadas)).toEqual(['10:00:00 gravacao iniciar', '10:49:00 gravacao parar']);
    expect(vmix.chamadas).toContain('11:03:00 carregar L2:reserva C:/videos/RB.mp4');
    expect(vmix.chamadas).toContain('11:20:10 descarregar L2:reserva');
    expect(gc.chamadas).toEqual([
      '12:00:05 gc entrar gc1',
      '12:00:13 gc sair gc1',
      '12:43:00 gc entrar gc2',
      '12:43:10 gc sair gc2',
    ]);
    expect(registroLegivel(motor, h('14:35'))).toEqual([
      'L1 10:00:00-10:49:00 encerrada',
      'L2 11:00:00-12:00:00 limite',
      'G 12:00:00-12:45:00 ok',
      'H 12:45:00-13:15:00 ok',
      'I 13:30:00-14:30:00 semSinal',
    ]);
    expect(avisos.avisos.map((a) => a.chave)).toEqual([
      `caiu:L1:${h('10:48:15')}`,
      'encerrada:L1',
      'semSinal:L2',
      'reserva:L2',
      `chegou:L2:${h('11:20:10')}`,
      'semSinal:I',
      'resumo:2026-11-29',
    ]);
    // Com a reserva no ar, a live entra com 10 s de sinal (11:20:10); a chegada só é anunciada com a live 60 s no ar
    // (a chave segue sendo a da entrada).
    expect(avisos.avisos.find((a) => a.chave.startsWith('chegou:L2:'))).toEqual(
      expect.objectContaining({ em: h('11:21:10'), texto: '11h21 — live L2 chegou → L2 no ar' }),
    );
  });
});

describe('contingência que sai no fim do vídeo (passos de 250 ms)', () => {
  const roteiro = (videos: Array<[inicio: string, fim: string, em: string]>) => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00'), gravado('B', 30)]);
    const { vmix, gc, motor } = montar(g);
    return simular({
      motor,
      relogios: [vmix, gc],
      de: h('09:55'),
      ate: h('10:35'),
      passoMs: 250,
      sinais: [
        ['SRT-1', true, '09:59'],
        ['SRT-1', false, '10:30'],
      ],
      videos,
    }).then(() => ({ vmix, motor }));
  };

  it('domingo: a live cai e o em seguida entra no fim de um vídeo da contingência', async () => {
    const { vmix } = await roteiro([
      ['10:30:00', '10:30:30', '10:30:16'],
      ['10:30:30', '10:31:15', '10:30:31'],
    ]);
    const linhas = noAr(vmix.chamadas);
    const contingencia = linhas.findIndex((c) => c.startsWith('10:30:15 noAr fixo:contingencia'));
    expect(contingencia).toBeGreaterThanOrEqual(0);
    // 300 ms antes do fim do vídeo (10:31:15): o primeiro tick em ou depois de 10:31:14,7.
    expect(linhas[contingencia + 1]).toMatch(/^10:31:14 noAr carregado:B:item/);
  });

  it('sem os vídeos, o mesmo roteiro entra 60 s depois da queda (10:31:00)', async () => {
    const { vmix } = await roteiro([]);
    const linhas = noAr(vmix.chamadas);
    const contingencia = linhas.findIndex((c) => c.startsWith('10:30:15 noAr fixo:contingencia'));
    expect(contingencia).toBeGreaterThanOrEqual(0);
    expect(linhas[contingencia + 1]).toMatch(/^10:31:00 noAr carregado:B:item/);
  });
});

describe('fim de semana simulado com o vMix travando (passos de 250 ms)', () => {
  it('domingo com vMix travando: corte de arquivo, contingência e tela, e Rede Minas que falham por instantes', async () => {
    const g = grade([
      live('L1', 'SRT-1', '10:00', '11:00', { gravar: true }),
      live('L2', 'SRT-2', '11:00', '12:00', { reserva: reserva('RB', 40) }),
      programaG(),
      gravado('H', 30),
      live('I', 'SRT-1', '13:30', '14:30'),
    ]);
    const { vmix, gc, avisos, motor } = montar(g);
    // (a) o corte para H falha uma vez (um tick); (b) contingência e tela falham por 1 s; (c) a Rede Minas
    // falha uma vez (um tick).
    vmix.falharNoArEntre('carregado:H:item', h('12:45'), h('12:45') + 250);
    vmix.falharNoArEntre('fixo:contingencia', h('13:15'), h('13:15:01'));
    vmix.falharNoArEntre('fixo:telaSeguranca', h('13:15'), h('13:15:01'));
    vmix.falharNoArEntre('fixo:redeMinas', h('14:30'), h('14:30') + 250);

    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('09:55'),
      ate: h('14:35'),
      passoMs: 250,
      sinais: [
        ['SRT-1', true, '09:59'],
        ['SRT-1', false, '10:48'],
        ['SRT-2', true, '11:20'],
        ['SRT-2', false, '12:10'],
      ],
    });

    const contingenciaETela = ['13:15:00 noAr fixo:contingencia corte pos:0', '13:15:00 noAr fixo:telaSeguranca corte pos:0'];
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr srt:SRT-1 corte pos:0',
      '10:48:15 noAr fixo:contingencia corte pos:0',
      '11:05:00 noAr carregado:L2:reserva corte pos:0',
      '11:20:10 noAr srt:SRT-2 corte pos:0',
      '12:00:00 noAr carregado:G:item corte pos:0',
      // (a) 12:45:00.000 o corte falha → contingência por baixo; 12:45:00.250 nova tentativa em corte, pos 250
      '12:45:00 noAr carregado:H:item corte pos:0',
      '12:45:00 noAr fixo:contingencia corte pos:0',
      '12:45:00 noAr carregado:H:item corte pos:250',
      // (b) 13:15:00.000–13:15:00.750: nada seguro entra, tudo tentado de novo a cada tick; 13:15:01 a contingência
      ...contingenciaETela,
      ...contingenciaETela,
      ...contingenciaETela,
      ...contingenciaETela,
      '13:15:01 noAr fixo:contingencia corte pos:0',
      // (c) a Rede Minas falha → tela; a nova tentativa 30 s depois coloca a Rede Minas
      '14:30:00 noAr fixo:redeMinas corte pos:0',
      '14:30:00 noAr fixo:telaSeguranca corte pos:0',
      '14:30:30 noAr fixo:redeMinas corte pos:0',
    ]);
    // H continuou no ar (e carregado) até a contingência de fato entrar.
    expect(vmix.chamadas.filter((c) => c.includes('descarregar H:item'))).toEqual(['13:15:01 descarregar H:item']);
    expect(gravacao(vmix.chamadas)).toEqual(['10:00:00 gravacao iniciar', '10:49:00 gravacao parar']);
    expect(gc.chamadas).toEqual([
      '12:00:05 gc entrar gc1',
      '12:00:13 gc sair gc1',
      '12:43:00 gc entrar gc2',
      '12:43:10 gc sair gc2',
    ]);
    expect(motor.fatos().filter((f) => f.tipo === 'arquivoFalhou')).toEqual([]);
    expect(registroLegivel(motor, h('14:35'))).toEqual([
      'L1 10:00:00-10:49:00 encerrada',
      'L2 11:00:00-12:00:00 limite',
      'G 12:00:00-12:45:00 ok',
      'H 12:45:00-13:15:00 ok',
      'I 13:30:00-14:30:00 semSinal',
    ]);
    expect(avisos.avisos.map((a) => a.chave)).toEqual([
      `caiu:L1:${h('10:48:15')}`,
      'encerrada:L1',
      'semSinal:L2',
      'reserva:L2',
      `chegou:L2:${h('11:20:10')}`,
      `fonteFixa:contingencia:${h('13:15')}`,
      'semSinal:I',
      `fonteFixa:redeMinas:${h('14:30')}`,
      'resumo:2026-11-29',
    ]);
    expect(avisos.avisos.map((a) => a.texto).filter((t) => t.includes('nada confirmado no ar'))).toEqual([
      '13h15 — contingência falhou e a tela de segurança também → nada confirmado no ar',
    ]);
    expect(avisos.avisos.find((a) => a.chave.startsWith('fonteFixa:redeMinas'))?.texto).toBe(
      '14h30 — Rede Minas falhou → tela de segurança no ar',
    );
  });
});

describe('vMix sem resposta atravessando um fixo (sonda da revisão final, I1)', () => {
  it('G às 12:00, H fixo às 12:45, I em seguida; vMix fora de 12:44:55 a 12:45:25: nada falha e a grade não acaba antes', async () => {
    const g = grade([programaG(), gravado('H', 30, '12:45'), gravado('I', 10)]);
    const { vmix, gc, avisos, motor } = montar(g);
    vmix.semRespostaEntre(h('12:44:55'), h('12:45:25'));

    await simular({ motor, relogios: [vmix, gc], de: h('11:55'), ate: h('13:30'), passoMs: 250, sinais: [] });

    const naTravada = (c: string) => c.slice(0, 8) >= '12:44:55' && c.slice(0, 8) < '12:45:25';
    // Fora da travada, o ar de sempre: H entra quando o vMix volta, na posição do relógio (25 s de programa), logo
    // depois da contingência que a camada de segurança vinha tentando.
    expect(noAr(vmix.chamadas).filter((c) => !naTravada(c))).toEqual([
      '12:00:00 noAr carregado:G:item corte pos:0',
      '12:45:25 noAr fixo:contingencia corte pos:0',
      '12:45:25 noAr carregado:H:item corte pos:25000',
      '13:15:00 noAr carregado:I:item corte pos:0',
      '13:25:00 noAr fixo:redeMinas corte pos:0',
    ]);
    // Na travada: o próprio H e, depois de 10 s sem resposta, a contingência e a tela a cada tick (sem resposta
    // também, sem ocorrência).
    const tentativas = noAr(vmix.chamadas).filter(naTravada);
    expect(tentativas.filter((c) => c.includes('noAr carregado:H:item')).length).toBeGreaterThan(0);
    const seguranca = tentativas.filter((c) => !c.includes('noAr carregado:H:item'));
    expect(new Set(seguranca.map((c) => c.slice(9)))).toEqual(
      new Set(['noAr fixo:contingencia corte pos:0', 'noAr fixo:telaSeguranca corte pos:0']),
    );
    expect(seguranca[0].slice(0, 8)).toBe('12:45:10');
    expect(motor.fatos().filter((f) => f.tipo === 'arquivoFalhou')).toEqual([]);
    expect(motor.encerrado(h('12:46'))).toBe(false);
    expect(registroLegivel(motor, h('13:30'))).toEqual([
      'G 12:00:00-12:45:00 ok',
      'H 12:45:00-13:15:00 ok',
      'I 13:15:00-13:25:00 ok',
    ]);
    expect(avisos.avisos.map((a) => a.chave)).toEqual(['resumo:2026-11-29']);
    expect(avisos.avisos.filter((a) => a.texto.includes('nada confirmado no ar'))).toEqual([]);
  });
});

describe('pisco de sinal com a reserva no ar (decisão de 2026-12-08)', () => {
  it('sinal de 2 s durante a reserva: a live não vai ao ar e a reserva não é cortada de novo', async () => {
    const g = grade([live('L2', 'SRT-2', '11:00', '12:00', { reserva: reserva('RB', 40) })]);
    const { vmix, gc, avisos, motor } = montar(g);

    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('10:55'),
      ate: h('12:05'),
      passoMs: 250,
      sinais: [
        ['SRT-2', true, '11:20'],
        ['SRT-2', false, '11:20:02'],
      ],
    });

    expect(vmix.chamadas.filter((c) => c.includes('srt:SRT-2'))).toEqual([]);
    expect(noAr(vmix.chamadas).filter((c) => c.includes('carregado:L2:reserva'))).toEqual([
      '11:05:00 noAr carregado:L2:reserva corte pos:0',
    ]);
    expect(noAr(vmix.chamadas)).toEqual([
      '11:00:00 noAr fixo:contingencia corte pos:0',
      '11:05:00 noAr carregado:L2:reserva corte pos:0',
      '11:45:00 noAr fixo:contingencia corte pos:0',
      '12:00:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(registroLegivel(motor, h('12:05'))).toEqual(['L2 11:00:00-12:00:00 reserva']);
    expect(avisos.avisos.map((a) => a.chave)).toEqual(['semSinal:L2', 'reserva:L2', 'resumo:2026-11-29']);
  });

  it('pisco que acaba no tempo da detecção, logo antes dos 10 s: a live vai ao ar por um instante e a reserva volta na posição do relógio', async () => {
    // O detector data o `ausente` de quando o áudio zerou, e só o percebe 1 a 2 s depois: o sinal some às 11:20:09
    // (antes do prazo, 11:20:10), mas o fato chega às 11:20:11, depois de o corte para a live já ter ido ao ar.
    const g = grade([live('L2', 'SRT-2', '11:00', '12:00', { reserva: reserva('RB', 40) })]);
    const { vmix, gc, avisos, motor } = montar(g);
    const passo = { motor, relogios: [vmix, gc], passoMs: 250 };

    await simular({ ...passo, de: h('10:55'), ate: h('11:20:10') + 750, sinais: [['SRT-2', true, '11:20']] });
    motor.observarSinal('SRT-2', false, h('11:20:09'));
    await simular({ ...passo, de: h('11:20:11'), ate: h('12:05'), sinais: [] });

    expect(noAr(vmix.chamadas)).toEqual([
      '11:00:00 noAr fixo:contingencia corte pos:0',
      '11:05:00 noAr carregado:L2:reserva corte pos:0',
      // O prazo: com o sinal presente até ali, corta para a live.
      '11:20:10 noAr srt:SRT-2 corte pos:0',
      // O `ausente` datado de antes do prazo desfaz a confirmação: a reserva volta, na posição do relógio (15 min 11 s).
      '11:20:11 noAr carregado:L2:reserva corte pos:911000',
      '11:45:00 noAr fixo:contingencia corte pos:0',
      '12:00:00 noAr fixo:redeMinas corte pos:0',
    ]);
    // A reserva sai do vMix no corte para a live e é carregada de novo para voltar.
    expect(vmix.chamadas.filter((c) => / (carregar|descarregar) L2:reserva/.test(c))).toEqual([
      '11:03:00 carregar L2:reserva C:/videos/RB.mp4',
      '11:20:10 descarregar L2:reserva',
      '11:20:11 carregar L2:reserva C:/videos/RB.mp4',
      '11:45:00 descarregar L2:reserva',
    ]);
    // Nenhum outro corte para a live.
    expect(noAr(vmix.chamadas).filter((c) => c.includes('srt:SRT-2'))).toEqual(['11:20:10 noAr srt:SRT-2 corte pos:0']);
    expect(registroLegivel(motor, h('12:05'))).toEqual(['L2 11:00:00-12:00:00 reserva']);
    expect(motor.linha().janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'reserva' });
    expect(avisos.avisos.map((a) => a.chave)).toEqual(['semSinal:L2', 'reserva:L2', 'resumo:2026-11-29']);
  });
});

/**
 * Revisão final: durante a confirmação (R1), a linha dá à reserva o fim no prazo da confirmação, no máximo 10 s à
 * frente. A reserva que volta ao ar fora do começo dela nesse intervalo cai na regra "quase no fim" (contingência no
 * lugar); um pisco desfaz a confirmação e a reserva volta a ter o fim dela, e então ela precisa voltar ao ar.
 */
describe('contingência "quase no fim" posta durante uma confirmação, desfeita por um pisco (revisão final)', () => {
  it('sem reinício nem falha do vMix: pisco no tempo da detecção, sinal de novo e outra queda; a reserva volta', async () => {
    const g = grade([live('L2', 'SRT-2', '11:00', '12:00', { reserva: reserva('RB', 40) })]);
    const { vmix, gc, avisos, motor } = montar(g);
    const passo = { motor, relogios: [vmix, gc], passoMs: 250 };

    await simular({ ...passo, de: h('10:55'), ate: h('11:20:10') + 750, sinais: [['SRT-2', true, '11:20']] });
    // O detector percebe às 11:20:10.9 a queda das 11:20:09, e o sinal volta às 11:20:10.95: os dois antes do tick.
    motor.observarSinal('SRT-2', false, h('11:20:09'));
    motor.observarSinal('SRT-2', true, h('11:20:10') + 950);
    await simular({ ...passo, de: h('11:20:11'), ate: h('11:20:14') - 250, sinais: [] });
    motor.observarSinal('SRT-2', false, h('11:20:14'));
    await simular({ ...passo, de: h('11:20:14'), ate: h('12:05'), sinais: [] });

    expect(noAr(vmix.chamadas)).toEqual([
      '11:00:00 noAr fixo:contingencia corte pos:0',
      '11:05:00 noAr carregado:L2:reserva corte pos:0',
      '11:20:10 noAr srt:SRT-2 corte pos:0',
      // A reserva volta com menos de 30 s até o prazo da nova confirmação (11:20:20.95): contingência no lugar.
      '11:20:11 noAr fixo:contingencia corte pos:0',
      // A queda das 11:20:14 desfaz a confirmação: a reserva volta a acabar às 11:45 e entra na posição do relógio.
      '11:20:14 noAr carregado:L2:reserva corte pos:914000',
      '11:45:00 noAr fixo:contingencia corte pos:0',
      '12:00:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(segmentosLegiveis(motor)).toContain('11:05:00-11:45:00 reserva');
    expect(registroLegivel(motor, h('12:05'))).toEqual(['L2 11:00:00-12:00:00 reserva']);
    expect(avisos.avisos.map((a) => a.chave)).toEqual(['semSinal:L2', 'reserva:L2', 'resumo:2026-11-29']);
  });

  it('corte da reserva sem resposta até ela cair na regra "quase no fim" de uma confirmação, depois um pisco: a reserva volta', async () => {
    const g = grade([live('L2', 'SRT-2', '11:00', '12:00', { reserva: reserva('RB', 40) })]);
    const { vmix, gc, motor } = montar(g);
    vmix.semRespostaEntre(h('11:05'), h('11:05:03'), 'noAr carregado:L2:reserva');

    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('10:55'),
      ate: h('12:05'),
      passoMs: 250,
      sinais: [
        ['SRT-2', true, '11:05:01'],
        ['SRT-2', false, '11:05:04'],
      ],
    });

    expect(noAr(vmix.chamadas)).toEqual([
      '11:00:00 noAr fixo:contingencia corte pos:0',
      // Sem resposta nos 2 s do começo da reserva (entrada natural, posição 0), um tick a cada 250 ms.
      ...Array<string>(4).fill('11:05:00 noAr carregado:L2:reserva corte pos:0'),
      ...Array<string>(4).fill('11:05:01 noAr carregado:L2:reserva corte pos:0'),
      // 11:05:02: a confirmação do sinal das 11:05:01 deu à reserva o fim em 11:05:11, a menos de 30 s.
      '11:05:02 noAr fixo:contingencia corte pos:0',
      // 11:05:04: a queda desfaz a confirmação, e a reserva entra na posição do relógio.
      '11:05:04 noAr carregado:L2:reserva corte pos:4000',
      '11:45:00 noAr fixo:contingencia corte pos:0',
      '12:00:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(registroLegivel(motor, h('12:05'))).toEqual(['L2 11:00:00-12:00:00 reserva']);
  });

  it('retomar durante a confirmação, seguido de um pisco: a reserva volta', async () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('RB', 40) })]);
    const { vmix, gc, motor } = montar(g);
    const passo = { motor, relogios: [vmix, gc], passoMs: 250 };

    await simular({ ...passo, de: h('09:55'), ate: h('10:06:02') - 250, sinais: [['SRT-1', true, '10:06']] });
    motor.retomar(); // estado do vMix desconhecido no meio da confirmação (prazo 10:06:10)
    await simular({ ...passo, de: h('10:06:02'), ate: h('11:05'), sinais: [['SRT-1', false, '10:06:04']] });

    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:05:00 noAr carregado:L:reserva corte pos:0',
      // Recolocada com 8 s até o prazo: a regra "quase no fim".
      '10:06:02 noAr fixo:contingencia corte pos:0',
      '10:06:04 noAr carregado:L:reserva corte pos:64000',
      '10:45:00 noAr fixo:contingencia corte pos:0',
      '11:00:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(registroLegivel(motor, h('11:05'))).toEqual(['L 10:00:00-11:00:00 reserva']);
  });

  it('fim que muda e segue a menos de 30 s (a reserva acaba de fato às 10:45): a contingência fica, sem novo comando, e a live entra no prazo', async () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('RB', 40) })]);
    const { vmix, gc, motor } = montar(g);
    const passo = { motor, relogios: [vmix, gc], passoMs: 250 };

    // Sinal às 10:44:40: prazo 10:44:50. Retomar às 10:44:45: a reserva volta com 5 s até o prazo (contingência).
    await simular({ ...passo, de: h('09:55'), ate: h('10:44:45') - 250, sinais: [['SRT-1', true, '10:44:40']] });
    motor.retomar();
    // Pisco às 10:44:48 (o fim volta a ser o da reserva, 10:45) e sinal de novo às 10:44:49 (prazo 10:44:59).
    await simular({
      ...passo,
      de: h('10:44:45'),
      ate: h('11:05'),
      sinais: [
        ['SRT-1', false, '10:44:48'],
        ['SRT-1', true, '10:44:49'],
      ],
    });

    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:05:00 noAr carregado:L:reserva corte pos:0',
      '10:44:45 noAr fixo:contingencia corte pos:0',
      '10:44:59 noAr srt:SRT-1 corte pos:0',
      '11:00:00 noAr fixo:redeMinas corte pos:0',
    ]);
  });
});

describe('Rede Minas no meio da grade (passos de 250 ms)', () => {
  const sab = (hora: string) => `2026-11-28 ${hora}`;
  const G2 = () =>
    grade(
      [gravado('A', 50, sab('08:00')), rede('R', sab('09:00')), gravado('B', 30, sab('14:00'))],
      [],
      '2026-11-28',
    );

  it('sábado: programa, Rede Minas das 9h às 14h, programa', async () => {
    const { vmix, gc, motor } = montar(G2());

    await simular({ motor, relogios: [vmix, gc], de: h(sab('07:55')), ate: h(sab('14:35')), passoMs: 250, sinais: [] });

    expect(noAr(vmix.chamadas)).toEqual([
      '08:00:00 noAr carregado:A:item corte pos:0',
      '08:50:00 noAr fixo:contingencia corte pos:0',
      '09:00:00 noAr fixo:redeMinas corte pos:0',
      '14:00:00 noAr carregado:B:item corte pos:0',
      '14:30:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(registroLegivel(motor, h(sab('14:35')))).toEqual([
      'A 08:00:00-08:50:00 ok',
      'R 09:00:00-14:00:00 ok',
      'B 14:00:00-14:30:00 ok',
    ]);
    expect(motor.encerrado(h(sab('12:00')))).toBe(false);
  });

  it('serviço reiniciado no meio da Rede Minas', async () => {
    const { vmix, gc, motor } = montar(G2());

    await simular({ motor, relogios: [vmix, gc], de: h(sab('12:00')), ate: h(sab('12:01')), passoMs: 250, sinais: [] });

    expect(noAr(vmix.chamadas)).toEqual(['12:00:00 noAr fixo:redeMinas corte pos:0']);
  });
});

describe('simulador', () => {
  it('entrega o sinal no primeiro tick em ou depois da hora do roteiro, com o instante do roteiro', async () => {
    const { vmix, gc, motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('09:59'),
      ate: h('10:02'),
      passoMs: 60_000,
      sinais: [['SRT-1', true, '10:00:30']],
    });
    expect(motor.fatos()).toEqual([{ tipo: 'sinal', input: 'SRT-1', presente: true, em: h('10:00:30') }]);
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:01:00 noAr srt:SRT-1 corte pos:0',
    ]);
  });
});
