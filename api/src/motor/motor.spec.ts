import { EdicaoRecusada } from './edicao';
import { Motor, OpcoesMotor, SementesMotor } from './motor';
import * as linhaDoTempoModulo from './linha-do-tempo';
import { Fato, GradeDoDia, TEMPOS_PADRAO } from './tipos';
import { falha, gravado, grade, live, programaG, reserva, sinal, video } from './testes/fabricas';
import { AvisosFalsos, GcFalso, VmixFalso, esvaziar, terminou } from './testes/portas-falsas';
import { simular } from './testes/simulador';
import { h, hms } from './testes/tempo';

function portas() {
  return { vmix: new VmixFalso(), gc: new GcFalso(), avisos: new AvisosFalsos() };
}

/** Motor com portas falsas; `tick(hora)` acerta o relógio das portas antes de cada tick. */
function montar(g: GradeDoDia, opcoes: OpcoesMotor = {}) {
  const p = portas();
  const motor = new Motor(g, p, TEMPOS_PADRAO, opcoes);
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
    const projetar = jest.spyOn(linhaDoTempoModulo, 'linhaDoTempo');
    try {
      const inicial = motor.linha();
      expect(motor.linha()).toEqual(inicial);
      expect(projetar).toHaveBeenCalledTimes(1);

      motor.observarSinal('SRT-1', true, h('10:05'));
      const comSinal = motor.linha();
      expect(comSinal).not.toEqual(inicial);
      expect(comSinal.janelas[0].inicioNoAr).toBe(h('10:05'));
      expect(projetar).toHaveBeenCalledTimes(2);

      motor.observarSinal('SRT-1', true, h('10:06'));
      expect(motor.linha()).toEqual(comSinal);
      expect(projetar).toHaveBeenCalledTimes(2);
    } finally {
      projetar.mockRestore();
    }
  });

  it('linha() devolve cópia: mudar o retorno não muda a próxima chamada', () => {
    const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    const antes = motor.linha();
    const guardada = structuredClone(antes);

    antes.janelas[0].desfecho = 'falhou';
    antes.janelas[0].inicioNoAr = 0;
    antes.segmentos.length = 0;

    const depois = motor.linha();
    expect(depois).not.toBe(antes);
    expect(depois).toEqual(guardada);
    expect(depois.segmentos.length).toBeGreaterThan(0);
    expect(depois.segmentos[0].inicio).toBe(-Infinity); // a cópia mantém os limites infinitos da linha
  });

  it('fatos() devolve cópia: mudar o retorno não muda os fatos', () => {
    const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    motor.observarSinal('SRT-1', true, h('09:59'));
    const copia = motor.fatos() as Fato[];
    copia.length = 0;
    expect(motor.fatos()).toEqual([sinal('SRT-1', true, '09:59')]);
  });

  it('sinais: null antes da primeira observação, depois o último sinal de cada input da grade', () => {
    const { motor } = montar(
      grade([live('L1', 'SRT-1', '10:00', '10:30'), live('L2', 'SRT-2', undefined, '11:00'), live('L3', 'SRT-1', undefined, '11:30')]),
    );
    expect(motor.sinais()).toEqual([
      { input: 'SRT-1', presente: null },
      { input: 'SRT-2', presente: null },
    ]);

    motor.observarSinal('SRT-1', true, h('09:59'));
    motor.observarSinal('SRT-2', false, h('10:00'));
    motor.observarSinal('SRT-1', false, h('10:10'));
    motor.observarSinal('SRT-9', true, h('10:11')); // fora da grade: não aparece
    expect(motor.sinais()).toEqual([
      { input: 'SRT-1', presente: false },
      { input: 'SRT-2', presente: false },
    ]);
  });

  describe('observarVideoDaContingencia', () => {
    const inicio = h('10:30:50');
    const fim = h('10:31:20');

    it('anota o primeiro vídeo', () => {
      const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
      motor.observarSinal('SRT-1', true, h('09:59'));
      motor.observarVideoDaContingencia(inicio, fim, h('10:30:51'));
      expect(motor.fatos().at(-1)).toEqual({ tipo: 'videoDaContingencia', inicio, fim, em: h('10:30:51') });
      expect(motor.fatos()).toHaveLength(2);
    });

    it('não anota de novo quando o fim muda até 500 ms', () => {
      const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
      motor.observarVideoDaContingencia(inicio, fim, h('10:30:51'));
      motor.observarVideoDaContingencia(inicio, fim + 400, h('10:30:52'));
      motor.observarVideoDaContingencia(inicio, fim - 500, h('10:30:53'));
      expect(motor.fatos()).toEqual([video('10:30:50', '10:31:20', '10:30:51')]);
    });

    it('anota quando o fim muda mais de 500 ms', () => {
      const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
      motor.observarVideoDaContingencia(inicio, fim, h('10:30:51'));
      motor.observarVideoDaContingencia(inicio, fim + 600, h('10:30:52'));
      expect(motor.fatos()).toEqual([
        video('10:30:50', '10:31:20', '10:30:51'),
        { tipo: 'videoDaContingencia', inicio, fim: fim + 600, em: h('10:30:52') },
      ]);
    });

    it('compara com o último fim anotado, não com o primeiro: a deriva devagar acaba anotada', () => {
      const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
      motor.observarVideoDaContingencia(inicio, fim, h('10:30:51'));
      motor.observarVideoDaContingencia(inicio, fim + 400, h('10:30:52')); // ignorado
      motor.observarVideoDaContingencia(inicio, fim + 800, h('10:30:53')); // 800 ms do último anotado: anota
      expect(motor.fatos().map((f) => (f.tipo === 'videoDaContingencia' ? f.fim : null))).toEqual([fim, fim + 800]);
    });

    it('nasce das sementes sabendo o último fim', () => {
      const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
        sementes: { fatos: [video('10:30:50', '10:31:20', '10:30:51')], avisosEmitidos: [], manual: false },
      });
      motor.observarVideoDaContingencia(inicio, fim, h('10:30:55'));
      expect(motor.fatos()).toEqual([video('10:30:50', '10:31:20', '10:30:51')]);
      motor.observarVideoDaContingencia(h('10:31:20'), h('10:32:00'), h('10:31:21'));
      expect(motor.fatos()).toHaveLength(2);
    });

    it('vai para aoAcrescentarFatos como qualquer fato novo', () => {
      const recebidos: Fato[][] = [];
      const { motor } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
        aoAcrescentarFatos: (fatos) => recebidos.push([...fatos]),
      });
      motor.observarVideoDaContingencia(inicio, fim, h('10:30:51'));
      motor.observarVideoDaContingencia(inicio, fim, h('10:30:52'));
      expect(recebidos).toEqual([[video('10:30:50', '10:31:20', '10:30:51')]]);
    });

    it('o fato novo muda a linha: a live caída é encerrada no fim do vídeo, não 60 s depois da queda', () => {
      const g = grade([live('L', 'SRT-1', '10:00', '11:00'), gravado('B', 30), gravado('C', 30, '12:00')]);
      const { motor } = montar(g);
      motor.observarSinal('SRT-1', true, h('09:59'));
      motor.observarSinal('SRT-1', false, h('10:30'));
      expect(motor.linha().janelas[0]).toMatchObject({ fim: h('10:31:00'), desfecho: 'encerrada' });

      motor.observarVideoDaContingencia(inicio, fim, h('10:30:51'));
      const { janelas } = motor.linha();
      expect(janelas[0]).toMatchObject({ fim: fim - TEMPOS_PADRAO.antecipacaoSaidaMs, desfecho: 'encerrada' });
      expect(janelas[1].inicioNoAr).toBe(fim - TEMPOS_PADRAO.antecipacaoSaidaMs);
    });
  });

  it('sinais: vêm das sementes e acompanham a troca da grade', () => {
    const g = grade([gravado('A', 20, '10:00'), live('L', 'SRT-1', '10:30', '11:00'), gravado('C', 30, '11:00')]);
    const { motor } = montar(g, {
      sementes: { fatos: [sinal('SRT-1', true, '10:25')], avisosEmitidos: [], manual: false },
    });
    expect(motor.sinais()).toEqual([{ input: 'SRT-1', presente: true }]);

    motor.trocarGrade(
      grade([gravado('A', 20, '10:00'), live('L', 'SRT-1', '10:30', '11:00', { inputSrt: 'SRT-2' }), gravado('C', 30, '11:00')]),
      h('10:10'),
    );
    expect(motor.sinais()).toEqual([{ input: 'SRT-2', presente: null }]);
  });

  it('tick, encerrado e registros usam a linha em cache: nada é copiado', async () => {
    const { motor, tick } = montar(grade([gravado('A', 30, '10:00')]));
    const copiar = jest.spyOn(globalThis, 'structuredClone');
    try {
      await tick(h('10:10'));
      motor.encerrado(h('10:40'));
      motor.registro(h('10:40'));
      motor.registroDeGcs(h('10:40'));
      expect(copiar).not.toHaveBeenCalled();
    } finally {
      copiar.mockRestore();
    }
  });

  it('registroDeGcs: os GCs dos itens terminados, com o previsto do nominal', async () => {
    const { motor, tick } = montar(grade([programaG()]));
    expect(motor.registroDeGcs(h('12:44'))).toEqual([]);
    await tick(h('12:00:06'));
    expect(motor.registroDeGcs(h('12:45'))).toEqual([
      {
        itemId: 'G',
        gcPadraoId: 'gc1',
        previstoInicio: h('12:00:05'),
        realInicio: h('12:00:05'),
        realFim: h('12:00:13'),
      },
      {
        itemId: 'G',
        gcPadraoId: 'gc2',
        previstoInicio: h('12:43:00'),
        realInicio: h('12:43:00'),
        realFim: h('12:43:10'),
      },
    ]);
  });

  it('trocarGrade: o registro de GCs usa a grade nova', () => {
    const { motor } = montar(grade([gravado('A', 20, '10:00'), gravado('C', 30, '11:00')]));
    const comGc = gravado('X', 10, undefined, {
      gcs: [{ gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5_000, duracaoMs: 8_000 }],
    });
    motor.trocarGrade(grade([gravado('A', 20, '10:00'), comGc, gravado('C', 30, '11:00')]), h('10:10'));
    expect(motor.registroDeGcs(h('11:30'))).toEqual([
      {
        itemId: 'X',
        gcPadraoId: 'gc1',
        previstoInicio: h('10:20:05'),
        realInicio: h('10:20:05'),
        realFim: h('10:20:13'),
      },
    ]);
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
    expect(motor.fatos()).toEqual([{ tipo: 'arquivoFalhou', itemId: 'B', alvo: 'item', caminho: 'C:/videos/B.mp4', em: h('10:38:01') }]);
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
      {
        chave: `gravacao:${h('10:00')}`,
        tipo: 'gravacao',
        texto: '10h00 — gravação não respondeu → A no ar',
        em: h('10:00'),
      },
    ]);
  });

  it('a porta de avisos recebe a data da grade como segundo argumento', async () => {
    const g = grade([gravado('A', 30, '10:00', { gravar: true })]);
    const { vmix, avisos, tick } = montar(g);
    vmix.falharGravacao();
    await tick(h('10:00'));
    expect(avisos.avisos).toHaveLength(1);
    expect(avisos.datas).toEqual([g.data]);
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
    expect(avisos.avisos.map((a) => a.chave)).toEqual(['falhou:A:item:C:/videos/A.mp4', 'resumo:2026-11-29']);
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
      inicioNoAr: null,
      desfecho: 'falhou',
    };
    const l = {
      itemId: 'L',
      nome: 'Missa',
      previstoInicio: h('10:30'),
      previstoFim: h('11:00'),
      realInicio: h('10:00'),
      realFim: h('11:00'),
      inicioNoAr: null,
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

  it('gcsNoAr: GC que entrou tem até; GC preso depois da ação tem até null', async () => {
    const gc1 = { gcPadraoId: 'gc1', referencia: 'inicio' as const, deslocamentoMs: 5_000, duracaoMs: 8_000 };
    const { gc, motor, tick } = montar(grade([gravado('A', 30, '10:00', { gcs: [gc1] })]));
    await tick(h('10:00'));
    expect(motor.gcsNoAr(h('10:00'))).toEqual([]);

    await tick(h('10:00:06'));
    expect(gc.chamadas).toEqual(['10:00:06 gc entrar gc1']);
    expect(motor.gcsNoAr(h('10:00:06'))).toEqual([{ gcPadraoId: 'gc1', ate: h('10:00:13') }]);

    // A saída falha: o GC segue contado no ar, mas nenhuma ação o põe lá.
    gc.falharGc('gc1');
    await tick(h('10:00:13'));
    expect(gc.chamadas.at(-1)).toBe('10:00:13 gc sair gc1');
    expect(motor.gcsNoAr(h('10:00:13'))).toEqual([{ gcPadraoId: 'gc1', ate: null }]);

    gc.normalizarGc('gc1');
    await tick(h('10:00:18'));
    expect(motor.gcsNoAr(h('10:00:18'))).toEqual([]);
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

// Plano 3: o serviço que reinicia no meio da grade volta com o que já aconteceu (foco de revisão 1).
describe('Motor — sementes', () => {
  const sementes = (extra: Partial<SementesMotor>): SementesMotor => ({
    fatos: [],
    avisosEmitidos: [],
    manual: false,
    ...extra,
  });

  it('sementes: a live que já estava no ar continua; a reserva não entra', async () => {
    const g = grade([live('L', 'SRT1', '10:00', '11:00', { reserva: reserva('R', 40) })]);
    const { vmix, avisos, tick } = montar(g, { sementes: sementes({ fatos: [sinal('SRT1', true, '10:00')] }) });
    await tick(h('10:30'));
    await tick(h('10:30:01'));
    expect(noAr(vmix.chamadas)).toEqual(['10:30:00 noAr srt:SRT1 corte pos:0']);
    expect(vmix.chamadas.filter((c) => c.includes('L:reserva'))).toEqual([]);
    expect(avisos.avisos.map((a) => a.chave)).not.toContain('reserva:L');
  });

  it('sementes: aviso já emitido não sai de novo', async () => {
    const g = grade([live('L', 'SRT1', '10:00', '11:00')]);
    // Sem a semente, a live sem sinal há 3 min avisa.
    const sem = montar(g);
    await sem.tick(h('10:03'));
    expect(sem.avisos.avisos.map((a) => a.chave)).toContain('semSinal:L');

    const com = montar(g, { sementes: sementes({ avisosEmitidos: ['semSinal:L'] }) });
    await com.tick(h('10:03'));
    await com.tick(h('10:04'));
    expect(com.avisos.avisos.map((a) => a.chave)).not.toContain('semSinal:L');
  });

  it('sementes: manual', async () => {
    const { vmix, motor, tick } = montar(grade([gravado('A', 30, '10:00')]), { sementes: sementes({ manual: true }) });
    expect(motor.manual).toBe(true);
    await tick(h('10:00'));
    expect(vmix.chamadas).toEqual([]);
  });

  it('aoAcrescentarFatos recebe os fatos novos, não as sementes', async () => {
    const recebidos: Fato[][] = [];
    const g = grade([live('L', 'SRT1', '10:00', '11:00'), gravado('B', 30, '11:00')]);
    const { vmix, motor, tick } = montar(g, {
      sementes: sementes({ fatos: [sinal('SRT1', true, '09:59')] }),
      aoAcrescentarFatos: (fatos) => recebidos.push([...fatos]),
    });
    motor.observarSinal('SRT1', true, h('10:00')); // igual ao último sinal das sementes: não é fato novo
    motor.observarSinal('SRT1', false, h('10:10'));
    vmix.falharCarregar('C:/videos/B.mp4');
    await tick(h('10:58')); // pré-carga de B: a falha vira fato no tick seguinte
    await tick(h('10:58:01'));
    expect(recebidos).toEqual([[sinal('SRT1', false, '10:10')], [falha('B', 'item', '10:58:01')]]);
    expect(motor.fatos()).toEqual([
      sinal('SRT1', true, '09:59'),
      sinal('SRT1', false, '10:10'),
      falha('B', 'item', '10:58:01'),
    ]);
  });
});

// Plano 3: o operador edita a grade armada (foco de revisão 2).
describe('Motor — trocarGrade', () => {
  /** A fixo 10:00 de 20 min e B em seguida (10:20), de 30 min, com o arquivo `caminho`. */
  const comB = (caminho: string) =>
    grade([gravado('A', 20, '10:00'), gravado('B', 30, undefined, { arquivo: { caminho, duracaoMs: 30 * 60_000 } })]);
  const X = 'C:/videos/X.mp4';
  const Y = 'C:/videos/Y.mp4';

  it('trocarGrade: arquivo novo de um item futuro já pré-carregado vai ao ar', async () => {
    const { vmix, motor, tick } = montar(comB(X));
    await tick(h('10:00'));
    await tick(h('10:18')); // pré-carga de B, com X
    expect(vmix.chamadas).toContain(`10:18:00 carregar B:item ${X}`);

    const nova = comB(Y);
    motor.trocarGrade(nova, h('10:19'));
    expect(motor.grade).toBe(nova);
    await tick(h('10:19'));
    expect(vmix.chamadas.filter((c) => c.startsWith('10:19'))).toEqual([
      '10:19:00 descarregar B:item',
      `10:19:00 carregar B:item ${Y}`,
    ]);
    await tick(h('10:20'));
    expect(noAr(vmix.chamadas).slice(-1)).toEqual(['10:20:00 noAr carregado:B:item corte pos:0']);
    expect(vmix.chamadas.filter((c) => c.includes(' carregar B:item '))).toHaveLength(2);
  });

  it('trocarGrade: a falha do arquivo antigo não vale para o novo', async () => {
    const { vmix, motor, tick } = montar(comB(X));
    vmix.falharCarregar(X);
    await tick(h('10:00'));
    await tick(h('10:18')); // pré-carga de B: X falha
    await tick(h('10:18:01'));
    expect(motor.fatos()).toEqual([falha('B', 'item', '10:18:01', X)]);
    expect(motor.linha().janelas[1].desfecho).toBe('falhou');

    motor.trocarGrade(comB(Y), h('10:19'));
    expect(motor.linha().janelas[1].desfecho).toBe('ok');
    expect(motor.fatos()).toEqual([falha('B', 'item', '10:18:01', X)]); // os fatos ficam
    await tick(h('10:19'));
    await tick(h('10:20'));
    expect(vmix.chamadas.filter((c) => c.includes(' carregar B:item '))).toEqual([
      `10:18:00 carregar B:item ${X}`,
      `10:19:00 carregar B:item ${Y}`,
    ]);
    expect(noAr(vmix.chamadas).slice(-1)).toEqual(['10:20:00 noAr carregado:B:item corte pos:0']);
  });

  it('trocarGrade recusada: a grade continua a antiga', async () => {
    const antiga = comB(X);
    const { motor, tick } = montar(antiga);
    await tick(h('10:10'));
    const linha = motor.linha();

    // A já começou: não muda.
    const mudaA = grade([gravado('A', 25, '10:00'), gravado('B', 30)]);
    let erro: unknown;
    try {
      motor.trocarGrade(mudaA, h('10:10'));
    } catch (e) {
      erro = e;
    }
    expect(erro).toBeInstanceOf(EdicaoRecusada);
    expect((erro as EdicaoRecusada).problemas).toEqual([{ tipo: 'mudaOQueJaComecou', itemId: 'A' }]);
    expect(motor.grade).toBe(antiga);
    expect(motor.linha()).toEqual(linha);

    // Grade inválida: o mesmo erro do construtor.
    expect(() => motor.trocarGrade(grade([gravado('A', 30)]), h('10:10'))).toThrow('grade inválida: primeiroNaoFixo');
    expect(motor.grade).toBe(antiga);
  });

  it('trocarGrade: GC novo conta como GC da grade', async () => {
    const gc3 = { gcPadraoId: 'gc3', referencia: 'inicio' as const, deslocamentoMs: 5_000, duracaoMs: 8_000 };
    const { gc, motor, tick } = montar(comB(X));
    await tick(h('10:05'));
    const comGc3 = comB(X);
    comGc3.itens[1].gcs = [gc3];
    motor.trocarGrade(comGc3, h('10:10'));
    motor.estadoDesconhecido();
    await tick(h('10:11'));
    expect(gc.chamadas).toEqual(['10:11:00 gc sair gc3']);
  });

  it('trocarGrade: o input da live nova conta como sem sinal (uma tela congelada nunca vai ao ar)', async () => {
    // A live entra na grade pela edição. O sinal chega e some entre dois ticks: a linha ainda pede a live (15 s de
    // imagem parada), mas o executor não corta para ela.
    const { vmix, motor, tick } = montar(grade([gravado('A', 20, '10:00'), gravado('C', 30, '11:00')]));
    await tick(h('10:00'));
    motor.trocarGrade(
      grade([gravado('A', 20, '10:00'), live('L', 'SRT9', undefined, '11:00'), gravado('C', 30, '11:00')]),
      h('10:10'),
    );
    await tick(h('10:20'));
    motor.observarSinal('SRT9', true, h('10:20') + 200);
    motor.observarSinal('SRT9', false, h('10:20') + 500);
    await tick(h('10:20:01'));
    expect(noAr(vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:20:00 noAr fixo:contingencia corte pos:0',
    ]);
  });

  it('trocarGrade: a live nova avisa sem sinal, com o nome dela (o avisador conhece a grade nova)', async () => {
    const { avisos, motor, tick } = montar(grade([gravado('A', 20, '10:00'), gravado('C', 30, '11:00')]));
    await tick(h('10:00'));
    const jogo = live('L', 'SRT9', undefined, '11:00', { nome: 'Jogo' });
    motor.trocarGrade(grade([gravado('A', 20, '10:00'), jogo, gravado('C', 30, '11:00')]), h('10:10'));
    await tick(h('10:22'));
    expect(avisos.avisos.map((a) => a.texto)).toEqual([
      '10h22 — live Jogo sem sinal há 2 min → contingência no ar até 11h00 (C)',
    ]);
  });

  it('trocarGrade: o registro usa o previsto da grade nova', () => {
    const { motor } = montar(grade([gravado('A', 20, '10:00'), gravado('C', 30, '11:00')]));
    motor.trocarGrade(grade([gravado('A', 20, '10:00'), gravado('X', 10), gravado('C', 30, '11:00')]), h('10:10'));
    expect(motor.registro(h('11:30')).map((r) => [r.itemId, hms(r.previstoInicio), hms(r.previstoFim)])).toEqual([
      ['A', '10:00:00', '10:20:00'],
      ['X', '10:20:00', '10:30:00'],
      ['C', '11:00:00', '11:30:00'],
    ]);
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
