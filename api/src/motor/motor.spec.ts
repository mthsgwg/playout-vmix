import { Motor } from './motor';
import { GradeDoDia } from './tipos';
import { gravado, grade, live, programaG, reserva, sinal } from './testes/fabricas';
import { AvisosFalsos, GcFalso, VmixFalso, esvaziar, terminou } from './testes/portas-falsas';
import { simular } from './testes/simulador';
import { h } from './testes/tempo';

function portas() {
  return { vmix: new VmixFalso(), gc: new GcFalso(), avisos: new AvisosFalsos() };
}

/** Motor com portas falsas; `tick(hora)` acerta o relógio das portas antes de cada tick. */
function montar(g: GradeDoDia) {
  const p = portas();
  const motor = new Motor(g, p);
  const tick = (agora: number) => {
    p.vmix.agora = agora;
    p.gc.agora = agora;
    return motor.tick(agora);
  };
  return { ...p, motor, tick };
}

const noAr = (chamadas: string[]) => chamadas.filter((c) => c.includes(' noAr '));

describe('Motor', () => {
  it('grade inválida não constrói', () =>
    expect(() => new Motor(grade([gravado('A', 30)]), portas())).toThrow('grade inválida: primeiroNaoFixo'));

  it('grade com id repetido não constrói (o ar ficaria preso no primeiro arquivo)', () =>
    expect(() => new Motor(grade([gravado('X', 30, '10:00'), gravado('X', 30)]), portas())).toThrow(
      'grade inválida: idDuplicado',
    ));

  it('observarSinal ignora repetição', () => {
    const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    motor.observarSinal('SRT-1', true, h('09:59'));
    motor.observarSinal('SRT-1', true, h('10:00'));
    motor.observarSinal('SRT-1', false, h('10:10'));
    expect(motor.fatos().length).toBe(2);
    expect(motor.fatos()).toEqual([sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:10')]);
  });

  it('linha em cache: recalcula só com fato novo', () => {
    const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    const inicial = motor.linha();
    expect(motor.linha()).toBe(inicial);

    motor.observarSinal('SRT-1', true, h('10:05'));
    const comSinal = motor.linha();
    expect(comSinal).not.toBe(inicial);
    expect(comSinal.janelas[0].inicioNoAr).toBe(h('10:05'));

    motor.observarSinal('SRT-1', true, h('10:06'));
    expect(motor.linha()).toBe(comSinal);
  });

  it('ticks não se sobrepõem (foco de revisão 5)', async () => {
    const { vmix, motor, tick } = montar(grade([gravado('A', 30, '10:00')]));
    vmix.atraso(500);
    const p1 = tick(h('10:00'));
    const p2 = tick(h('10:00') + 250);
    await Promise.all([p1, p2]);
    expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);
    expect(vmix.chamadas).toEqual([
      '10:00:00 carregar A:item C:/videos/A.mp4',
      '10:00:00 noAr carregado:A:item corte pos:0',
    ]);

    // Terminado o tick lento, o seguinte roda normalmente.
    vmix.atraso(0);
    await tick(h('10:30'));
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:30:00 noAr fixo:redeMinas corte pos:0',
    ]);
    expect(motor.fatos()).toEqual([]);
  });

  it('pré-carga lenta não segura o corte do tick seguinte', async () => {
    // A pré-carga de B (11:00) começa às 10:58 e fica pendurada (no vMix real, até ~32 s). A live cai às 10:58: a
    // contingência vence às 10:58:15 e entra nesse tick. Se o tick das 10:58 esperasse B, os seguintes seriam pulados
    // (ticks não se sobrepõem) e a imagem congelada ficaria no ar.
    const { vmix, motor, tick } = montar(grade([live('L', 'SRT-1', '10:00', '11:00'), gravado('B', 30, '11:00')]));
    vmix.segurar('carregar B:item');
    motor.observarSinal('SRT-1', true, h('09:59'));
    await tick(h('10:00'));
    expect(await terminou(tick(h('10:58')))).toBe(true);
    motor.observarSinal('SRT-1', false, h('10:58'));
    await tick(h('10:58:14'));
    expect(await terminou(tick(h('10:58:15')))).toBe(true);
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr srt:SRT-1 corte pos:0',
      '10:58:15 noAr fixo:contingencia corte pos:0',
    ]);

    // B termina depois e entra às 11:00 sem nova carga.
    vmix.retida('carregar B:item').resolver();
    await esvaziar();
    await tick(h('11:00'));
    expect(vmix.chamadas.filter((c) => c.includes(' carregar '))).toEqual(['10:58:00 carregar B:item C:/videos/B.mp4']);
    expect(noAr(vmix.chamadas).slice(-1)).toEqual(['11:00:00 noAr carregado:B:item corte pos:0']);
  });

  it('falha do executor vira fato e o aviso já descreve a linha recalculada', async () => {
    const { vmix, avisos, motor, tick } = montar(
      grade([gravado('A', 30, '10:00'), gravado('B', 20, '10:40'), gravado('C', 20, '11:30')]),
    );
    vmix.falharCarregar('C:/videos/B.mp4');
    await tick(h('10:38')); // pré-carga de B: a falha vira fato no tick seguinte
    await tick(h('10:38:01'));
    expect(motor.fatos()).toEqual([{ tipo: 'arquivoFalhou', itemId: 'B', alvo: 'item', em: h('10:38:01') }]);
    // Com a linha anterior à falha, a contingência iria só até 10h40 (B).
    expect(avisos.avisos.map((a) => a.texto)).toEqual([
      '10h38 — arquivo de B falhou → contingência no ar até 11h30 (C)',
    ]);
  });

  it('ocorrências do executor viram aviso', async () => {
    const { vmix, avisos, tick } = montar(grade([gravado('A', 30, '10:00', { gravar: true })]));
    vmix.falharGravacao();
    await tick(h('10:00'));
    expect(avisos.avisos).toEqual([
      { chave: `gravacao:${h('10:00')}`, texto: '10h00 — gravação não respondeu → A no ar', em: h('10:00') },
    ]);
  });

  it('live que o vMix não aceita: o aviso usa o nome da live e diz o que ficou no ar', async () => {
    const { vmix, avisos, motor, tick } = montar(
      grade([live('L', 'SRT-1', '10:00', '11:00', { nome: 'Jogo ao vivo', reserva: reserva('R', 30) })]),
    );
    motor.observarSinal('SRT-1', true, h('09:59'));
    vmix.falharNoAr('srt:SRT-1');
    await tick(h('10:00'));
    await tick(h('10:00:01'));
    expect(avisos.avisos.map((a) => a.texto)).toEqual([
      '10h00 — vMix não colocou Jogo ao vivo no ar → contingência no ar, tentando de novo',
    ]);
  });

  it('aviso que falha ao enviar não derruba o tick', async () => {
    const { vmix, avisos, motor, tick } = montar(grade([gravado('A', 30, '10:00')]));
    vmix.falharCarregar('C:/videos/A.mp4');
    avisos.falharEnvio();
    await expect(tick(h('09:58'))).resolves.toBeUndefined();
    await expect(tick(h('10:00'))).resolves.toBeUndefined();
    // O segundo tick também avaliou e enviou (o resumo sai quando a grade, só com A que falhou, termina às 10:00).
    expect(avisos.avisos.map((a) => a.chave)).toEqual(['falhou:A:item', 'resumo:2026-11-29']);
    expect(motor.fatos()).toHaveLength(1);
  });

  it('assumir manual para de agir; retomar volta pelo relógio', async () => {
    const { vmix, motor, tick } = montar(grade([gravado('A', 30, '10:00')]));
    motor.assumirManual();
    await tick(h('10:00'));
    expect(vmix.chamadas).toEqual([]);

    motor.retomar();
    await tick(h('10:05'));
    expect(vmix.chamadas).toEqual([
      '10:05:00 carregar A:item C:/videos/A.mp4',
      '10:05:00 noAr carregado:A:item corte pos:300000',
      '10:05:00 gravacao parar', // retomar esquece o vMix: a gravação passa a ser desconhecida
    ]);
  });

  it('manual: reflete o executor', () => {
    const { motor } = montar(grade([gravado('A', 30, '10:00')]));
    expect(motor.manual).toBe(false);
    motor.assumirManual();
    expect(motor.manual).toBe(true);
    motor.retomar();
    expect(motor.manual).toBe(false);
  });

  it('gravado curto cujo corte sempre falha vira arquivoFalhou e registro "falhou"', async () => {
    // 35 s: o corte falha desde as 12:00:00 e, antes de completar os 10 s de tentativas, a retomada fica a menos de
    // 30 s do fim e a contingência assume. O arquivo ainda precisa virar fato (e não "ok" no registro).
    const g = gravado('g', 0, '12:00', { arquivo: { caminho: 'C:/videos/g.mp4', duracaoMs: 35_000 } });
    const { vmix, motor, tick } = montar(grade([g]));
    vmix.falharNoAr('carregado:g:item');
    for (let t = h('11:58'); t <= h('12:01'); t += 1000) await tick(t);

    expect(motor.fatos()).toEqual([expect.objectContaining({ tipo: 'arquivoFalhou', itemId: 'g', alvo: 'item' })]);
    expect(motor.registro(h('12:01'))[0].desfecho).toBe('falhou');
  });

  it('registro: real da linha, previsto do plano nominal, só janelas já terminadas', async () => {
    const { vmix, motor, tick } = montar(
      grade([
        gravado('A', 30, '10:00', { nome: 'Abertura' }),
        live('L', 'SRT-1', undefined, '11:00', { nome: 'Missa' }),
      ]),
    );
    vmix.falharCarregar('C:/videos/A.mp4');
    await tick(h('09:58')); // pré-carga de A: a falha vira fato no tick seguinte
    await tick(h('09:58:01'));

    const a = {
      itemId: 'A',
      nome: 'Abertura',
      previstoInicio: h('10:00'),
      previstoFim: h('10:30'),
      realInicio: h('10:00'),
      realFim: h('10:00'),
      desfecho: 'falhou',
    };
    const l = {
      itemId: 'L',
      nome: 'Missa',
      previstoInicio: h('10:30'),
      previstoFim: h('11:00'),
      realInicio: h('10:00'),
      realFim: h('11:00'),
      desfecho: 'semSinal',
    };
    expect(motor.registro(h('09:59'))).toEqual([]);
    expect(motor.registro(h('10:59'))).toEqual([a]);
    expect(motor.registro(h('11:00'))).toEqual([a, l]);
  });
  it('estadoDesconhecido: esquece o vMix e os GCs da grade passam a contar como no ar', async () => {
    const { gc, motor, tick } = montar(grade([programaG()]));
    await tick(h('12:00:06'));
    expect(gc.chamadas).toEqual(['12:00:06 gc entrar gc1']);

    motor.estadoDesconhecido();
    await tick(h('12:00:07'));
    expect(gc.chamadas.slice(1)).toEqual(['12:00:07 gc sair gc2', '12:00:07 gc entrar gc1']);
  });

  it('encerrado: falso antes do fim; verdadeiro com a Rede Minas aplicada; verdadeiro 30 min depois mesmo sem aplicar', async () => {
    const { motor, tick } = montar(grade([gravado('A', 30, '10:00')]));
    await tick(h('10:00'));
    expect(motor.encerrado(h('10:29:59'))).toBe(false);
    // O fim chegou, mas a Rede Minas ainda não foi aplicada (nenhum tick depois do fim).
    expect(motor.encerrado(h('10:30'))).toBe(false);
    await tick(h('10:30'));
    expect(motor.encerrado(h('10:30'))).toBe(true);

    // Rede Minas e tela de segurança falham: nada de seguro foi aplicado; só 30 min depois do fim vale desistir.
    const sem = montar(grade([gravado('A', 30, '10:00')]));
    sem.vmix.falharNoAr('fixo:redeMinas');
    sem.vmix.falharNoAr('fixo:telaSeguranca');
    await sem.tick(h('10:00'));
    await sem.tick(h('10:30'));
    expect(sem.motor.encerrado(h('10:30'))).toBe(false);
    expect(sem.motor.encerrado(h('10:59:59'))).toBe(false);
    expect(sem.motor.encerrado(h('11:00'))).toBe(true);
  });

  it('encerrado: só a tela de segurança no ar (Rede Minas falha) não encerra; a nova tentativa que entra encerra', async () => {
    const { vmix, motor, tick } = montar(grade([gravado('A', 30, '10:00')]));
    vmix.falharNoAr('fixo:redeMinas');
    await tick(h('10:00'));
    await tick(h('10:30'));
    // A tela entrou no lugar da Rede Minas: a fonte pedida conta como aplicada, mas o ar ainda não está seguro.
    expect(noAr(vmix.chamadas).slice(-2)).toEqual([
      '10:30:00 noAr fixo:redeMinas corte pos:0',
      '10:30:00 noAr fixo:telaSeguranca corte pos:0',
    ]);
    expect(motor.encerrado(h('10:30'))).toBe(false);

    // O executor tenta a Rede Minas de novo a cada 30 s com a tela no ar; falhando, o runtime segue ticando.
    await tick(h('10:30:30'));
    expect(noAr(vmix.chamadas).slice(-1)).toEqual(['10:30:30 noAr fixo:redeMinas corte pos:0']);
    expect(motor.encerrado(h('10:30:30'))).toBe(false);
    expect(motor.encerrado(h('10:59:00'))).toBe(false); // fim + 29 min
    expect(motor.encerrado(h('11:00'))).toBe(true); // fim + 30 min: desiste

    // A Rede Minas volta antes disso: a próxima tentativa a põe no ar e só então o motor encerra.
    vmix.normalizarNoAr('fixo:redeMinas');
    await tick(h('10:30:45'));
    expect(motor.encerrado(h('10:30:45'))).toBe(false); // ainda não passaram os 30 s da última tentativa
    await tick(h('10:31'));
    expect(noAr(vmix.chamadas).slice(-1)).toEqual(['10:31:00 noAr fixo:redeMinas corte pos:0']);
    expect(motor.encerrado(h('10:31'))).toBe(true);
  });

  // Revisão final, I3 (§6.6): o motor só encerra com o ar limpo; GC ou gravação presos seguram até o fim + 30 min.
  describe('encerrado com GC ou gravação presos no fim', () => {
    const gcFim = { gcPadraoId: 'gcFim', referencia: 'fim' as const, deslocamentoMs: 30_000, duracaoMs: 60_000 };
    const g = grade([gravado('G', 45, '12:00', { gravar: true, gcs: [gcFim] })]);

    /** G no ar gravando, gcFim no ar desde 12:44:30; no tick das 12:45 falham o `sair` do GC e/ou o `pararGravacao`. */
    async function sonda({ gcFalha = true, gravacaoFalha = true } = {}) {
      const m = montar(g);
      await m.tick(h('12:00'));
      await m.tick(h('12:44:30'));
      expect(m.gc.chamadas).toEqual(['12:44:30 gc entrar gcFim']);
      if (gcFalha) m.gc.falharGc('gcFim');
      if (gravacaoFalha) m.vmix.falharGravacao();
      await m.tick(h('12:45'));
      expect(noAr(m.vmix.chamadas).slice(-1)).toEqual(['12:45:00 noAr fixo:redeMinas corte pos:0']);
      return m;
    }

    it('sair do GC e StopRecording falhando no fim: não encerra; encerra quando os dois dão certo', async () => {
      const m = await sonda();
      expect(m.motor.encerrado(h('12:45'))).toBe(false);

      m.gc.normalizarGc('gcFim');
      m.vmix.falharGravacao(false);
      await m.tick(h('12:45:05'));
      expect(m.gc.chamadas.slice(-1)).toEqual(['12:45:05 gc sair gcFim']);
      expect(m.vmix.chamadas.slice(-1)).toEqual(['12:45:05 gravacao parar']);
      expect(m.motor.encerrado(h('12:45:05'))).toBe(true);
    });

    it('presos de vez: só desiste no fim + 30 min', async () => {
      const m = await sonda();
      await m.tick(h('12:45:05'));
      expect(m.motor.encerrado(h('13:14:59'))).toBe(false);
      expect(m.motor.encerrado(h('13:15'))).toBe(true);
    });

    it('só o GC preso, ou só a gravação presa, já segura o encerramento', async () => {
      expect((await sonda({ gravacaoFalha: false })).motor.encerrado(h('12:45'))).toBe(false);
      expect((await sonda({ gcFalha: false })).motor.encerrado(h('12:45'))).toBe(false);
      expect((await sonda({ gcFalha: false, gravacaoFalha: false })).motor.encerrado(h('12:45'))).toBe(true);
    });
  });

  it('encerrado acompanha os fatos: o fim é o da linha atual (live encerrada antes do limite)', async () => {
    const { motor, tick } = montar(grade([live('L', 'SRT-1', '10:00', '12:00')]));
    motor.observarSinal('SRT-1', true, h('09:59'));
    await tick(h('10:00'));
    expect(motor.encerrado(h('10:20'))).toBe(false); // o limite é 12:00

    // O sinal cai às 10:10 e não volta em 60 s: a live encerra às 10:11 e a Rede Minas assume.
    motor.observarSinal('SRT-1', false, h('10:10'));
    await tick(h('10:11'));
    expect(motor.encerrado(h('10:10:59'))).toBe(false);
    expect(motor.encerrado(h('10:11'))).toBe(true);
  });
});

describe('Motor — nunca corta para uma live sem sinal (§6.5: uma tela congelada nunca vai ao ar)', () => {
  /** Chamadas `noAr` a partir de `hora` ('HH:MM:SS' no começo de cada chamada). */
  const noArDesde = (chamadas: string[], hora: string) => noAr(chamadas).filter((c) => c >= hora);

  it('corte para a live falhou e o sinal some: o vMix que volta nos 15 s não põe a imagem congelada no ar', async () => {
    const { vmix, gc, motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    vmix.falharNoArEntre('srt:SRT-1', h('10:00'), h('10:10:05'));
    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('09:59'),
      ate: h('10:10:30'),
      passoMs: 1000,
      sinais: [
        ['SRT-1', true, '09:59'],
        ['SRT-1', false, '10:10'],
      ],
    });
    expect(noAr(vmix.chamadas).slice(0, 2)).toEqual([
      '10:00:00 noAr srt:SRT-1 corte pos:0',
      '10:00:00 noAr fixo:contingencia corte pos:0',
    ]);
    // Sem sinal desde 10:10: nenhuma tentativa de live; a contingência que já estava no ar fica.
    expect(noArDesde(vmix.chamadas, '10:10')).toEqual(['10:10:15 noAr fixo:contingencia corte pos:0']);
  });

  it('com a reserva no ar por baixo de um corte para a live que falhou: a reserva fica até a contingência', async () => {
    const { vmix, gc, motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })]));
    vmix.falharNoArEntre('srt:SRT-1', h('10:10'), h('10:20:05'));
    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('09:59'),
      ate: h('10:20:30'),
      passoMs: 1000,
      // Com a reserva no ar, a live entra com 10 s de sinal: o corte para ela é às 10:10.
      sinais: [
        ['SRT-1', true, '10:09:50'],
        ['SRT-1', false, '10:20'],
      ],
    });
    expect(noAr(vmix.chamadas).slice(0, 3)).toEqual([
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:05:00 noAr carregado:L:reserva corte pos:0',
      '10:10:00 noAr srt:SRT-1 corte pos:0',
    ]);
    expect(noArDesde(vmix.chamadas, '10:20')).toEqual(['10:20:15 noAr fixo:contingencia corte pos:0']);
  });

  it('live no ar que perde o sinal: nenhum comando nos 15 s, contingência depois', async () => {
    const { vmix, gc, motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('09:59'),
      ate: h('10:10:30'),
      passoMs: 1000,
      sinais: [
        ['SRT-1', true, '09:59'],
        ['SRT-1', false, '10:10'],
      ],
    });
    expect(vmix.chamadas.filter((c) => c >= '10:00:01')).toEqual(['10:10:15 noAr fixo:contingencia corte pos:0']);
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr srt:SRT-1 corte pos:0',
      '10:10:15 noAr fixo:contingencia corte pos:0',
    ]);
  });

  it('a live sem sinal é tentada de novo a cada tick: o sinal volta e ela entra', async () => {
    const { vmix, gc, motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    vmix.falharNoArEntre('srt:SRT-1', h('10:00'), h('10:10:05'));
    await simular({
      motor,
      relogios: [vmix, gc],
      de: h('09:59'),
      ate: h('10:10:30'),
      passoMs: 1000,
      sinais: [
        ['SRT-1', true, '09:59'],
        ['SRT-1', false, '10:10'],
        ['SRT-1', true, '10:10:10'],
      ],
    });
    expect(noArDesde(vmix.chamadas, '10:10')).toEqual(['10:10:10 noAr srt:SRT-1 corte pos:0']);
  });
});
