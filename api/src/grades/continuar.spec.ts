import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InfoArquivo, SistemaDeArquivos } from '../midia/arquivos';
import { LeitorDeMidia } from '../midia/leitor-de-midia';
import { Instante } from '../motor';
import { h } from '../motor/testes/tempo';
import { PlayoutService } from '../no-ar/playout.service';
import { Evento } from '../servico/evento.entity';
import { EventosService } from '../servico/eventos.service';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { criarRuntimeDeTeste, RuntimeDeTeste } from '../servico/testes/runtime-de-teste';
import { ArmadaService } from './armada.service';
import { GradeEntidade } from './grade.entity';
import { doBanco } from './grades.service';
import { GradeSalva, ItemDia } from './tipos';

const SABADO = '2026-12-12';
const DOMINGO = '2026-12-13';
/** Um horário do sábado. */
const t = (hora: string): Instante => h(`${SABADO} ${hora}`);
const noSabado = (hora: string): string => `${SABADO}T${hora}-03:00`;
const RECENTE = Date.parse('2026-12-10T10:00:00-03:00');
const MIN = 60_000;

const arquivo = (caminho: string) => ({ tipo: 'arquivo', caminho });
const inicioEm = (horario: string | null) => (horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario });

/** Um item gravado como a tela o manda, com o arquivo `D:\<id>.mp4`. */
const gravado = (id: string, nome: string, horario: string | null) => ({
  id,
  nome,
  tipo: 'gravado',
  inicio: inicioEm(horario),
  origem: arquivo(`D:\\${id}.mp4`),
});
/** A grade da manhã: A às 14h00, 30 min. */
const A = gravado('a', 'A', '14:00:00');
/** O item novo da continuação. */
const B = (horario: string | null = '16:00:00') => gravado('b', 'B', horario);

const arq = (caminho: string): InfoArquivo => ({ caminho, modificadoEm: RECENTE, tamanho: 1000 });

const noAr = (chamadas: string[]): string[] => chamadas.filter((c) => c.includes(' noAr '));

interface Servico {
  teste: AppDeTeste;
  playout: PlayoutService;
  armada: ArmadaService;
  rt: RuntimeDeTeste;
  grades: Repository<GradeEntidade>;
  eventos: Repository<Evento>;
  /** Acerta o relógio do serviço e o das portas falsas, e dá um ciclo do runtime. */
  ciclo(agora: Instante): Promise<void>;
}

describe('continuar a grade armada de hoje depois que ela terminou', () => {
  /** A duração que o ffprobe falso lê de cada caminho (padrão 30 min). */
  let duracoes: Record<string, number>;
  const soltos = ['a', 'b', 'c'].map((id) => arq(`D:\\${id}.mp4`));
  const arquivos: SistemaDeArquivos = {
    info: jest.fn(async (caminho: string) => {
      const achado = soltos.find((a) => a.caminho === caminho);
      if (!achado) throw new Error(`o arquivo "${caminho}" não existe`);
      return achado;
    }),
    listar: jest.fn(async () => []),
    espacoLivre: jest.fn(async () => 0),
  };
  const midia = { duracaoMs: jest.fn<Promise<number>, [string]>() } satisfies LeitorDeMidia;
  const abertos: AppDeTeste[] = [];
  let pasta: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    duracoes = {};
    // `mockReset`: um `mockImplementationOnce` que um teste não usou não passa para o seguinte.
    midia.duracaoMs.mockReset();
    midia.duracaoMs.mockImplementation(async (caminho) => duracoes[caminho] ?? 30 * MIN);
    pasta = await mkdtemp(join(tmpdir(), 'continuar-'));
  });

  afterEach(async () => {
    for (const aberto of abertos.splice(0)) await aberto.fechar();
    await rm(pasta, { recursive: true, force: true });
  });

  async function subir(agora: string, banco?: string): Promise<Servico> {
    const rt = criarRuntimeDeTeste();
    const teste = await criarAppDeTeste({
      agora,
      banco,
      dependencias: { arquivos, midia, criarRuntime: rt.criarRuntime, avisos: rt.avisos },
    });
    abertos.push(teste);
    const playout = teste.app.get(PlayoutService);
    return {
      teste,
      playout,
      armada: teste.app.get(ArmadaService),
      rt,
      grades: teste.app.get(getRepositoryToken(GradeEntidade)),
      eventos: teste.app.get(getRepositoryToken(Evento)),
      async ciclo(instante) {
        teste.relogio.agora = instante;
        rt.vmix.agora = instante;
        rt.gc.agora = instante;
        await playout.runtime.ciclo(instante);
      },
    };
  }

  async function fechar(servico: Servico): Promise<void> {
    abertos.splice(abertos.indexOf(servico.teste), 1);
    await servico.teste.fechar();
  }

  /** O rascunho da data, pelo caminho da tela: o modelo do dia da semana e a grade gerada dele. */
  async function rascunho(servico: Servico, itens: object[], gravacoes: object[] = [], data = SABADO) {
    const dia = data === SABADO ? 6 : 0;
    expect((await servico.teste.http.put(`/api/modelos/${dia}`).send({ itens, gravacoes })).status).toBe(200);
    const gerar = await servico.teste.http.post(`/api/grades/${data}/gerar`).send({});
    expect(gerar.status).toBe(200);
    return gerar.body as GradeSalva;
  }

  async function armada(servico: Servico, itens: object[], gravacoes: object[] = [], data = SABADO) {
    await rascunho(servico, itens, gravacoes, data);
    const res = await servico.teste.http.post(`/api/grades/${data}/armar`).send({});
    expect(res.status).toBe(200);
    return res.body.grade as GradeSalva;
  }

  /** O motor da manhã nasce às 13h50, põe A no ar às 14h00 e encerra no fim dele. */
  async function rodarAManha(servico: Servico, ate = ['14:30']): Promise<void> {
    for (const hora of ['13:50', '14:00', ...ate]) await servico.ciclo(t(hora));
  }

  /** A grade de A, armada às 13h45, que foi ao ar e encerrou; o relógio às 15h20. */
  async function terminada(banco?: string): Promise<{ servico: Servico; grade: GradeSalva }> {
    const servico = await subir(noSabado('13:45:00'), banco);
    const grade = await armada(servico, [A]);
    await rodarAManha(servico);
    expect(servico.playout.dataEmAndamento).toBeNull();
    expect(servico.playout.encerrou(SABADO)).toBe(true);
    servico.teste.relogio.agora = t('15:20');
    return { servico, grade };
  }

  /** A grade de A, com o operador no manual desde as 14h10; às 14h40 o motor terminou, mas segue vivo. */
  async function noManualFechando(banco?: string): Promise<{ servico: Servico; grade: GradeSalva }> {
    const servico = await subir(noSabado('13:45:00'), banco);
    const grade = await armada(servico, [A]);
    await rodarAManha(servico, []);
    servico.teste.relogio.agora = t('14:10');
    expect((await servico.teste.http.post('/api/no-ar/assumir-manual').send({})).status).toBe(200);
    await servico.ciclo(t('14:30'));
    await servico.ciclo(t('14:40'));
    expect(servico.playout.dataEmAndamento).toBe(SABADO);
    expect(servico.playout.runtime.motor?.manual).toBe(true);
    return { servico, grade };
  }

  /** A grade de A com a Rede Minas que não entra no fim: às 14h40 o motor, no automático, ainda está fechando. */
  async function fechandoNoAutomatico(): Promise<{ servico: Servico; grade: GradeSalva }> {
    const servico = await subir(noSabado('13:45:00'));
    const grade = await armada(servico, [A]);
    servico.rt.vmix.falharNoAr('fixo:redeMinas');
    await rodarAManha(servico, ['14:30', '14:40']);
    expect(servico.playout.dataEmAndamento).toBe(SABADO);
    expect(servico.playout.runtime.motor?.manual).toBe(false);
    return { servico, grade };
  }

  const continuar = (servico: Servico, corpo: object, data = SABADO) =>
    servico.teste.http.post(`/api/grades/${data}/continuar`).send(corpo);
  const guardada = async (servico: Servico) => servico.grades.findOneByOrFail({ data: SABADO });
  const textosDosEventos = async (servico: Servico) =>
    (await servico.eventos.find({ order: { id: 'ASC' } })).map((e) => `${e.tipo}: ${e.texto}`);
  const tiposDosEventos = async (servico: Servico) => (await textosDosEventos(servico)).map((e) => e.split(':')[0]);
  const resumos = (servico: Servico) => servico.rt.avisos.avisos.filter((a) => a.chave === `resumo:${SABADO}`);
  const recusa = (statusCode: number, linha: string) => ({ statusCode, message: [linha] });

  it('continua a grade terminada: o item novo vai ao ar às 16h00, com a Rede Minas até lá', async () => {
    const { servico, grade } = await terminada();

    const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      data: SABADO,
      armada: true,
      itens: [
        { id: 'a', congelado: { tipo: 'gravado' } },
        { id: 'b', congelado: { tipo: 'gravado', arquivo: { caminho: 'D:\\b.mp4', duracaoMs: 30 * MIN } } },
      ],
      gravacoes: [],
      trechos: [{ primeiroItemId: 'b', abertoEm: t('15:20') }],
    });
    expect(res.body.versao).toBeGreaterThan(grade.versao);
    expect(doBanco(await guardada(servico))).toEqual(res.body);
    expect(servico.playout.encerrou(SABADO)).toBe(false);

    // O motor do trecho novo nasce no preparo dele, só com o item novo.
    await servico.ciclo(t('15:45'));
    expect(servico.playout.dataEmAndamento).toBeNull();
    await servico.ciclo(t('15:50'));
    expect(servico.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['b']);
    expect(servico.playout.runtime.motor?.manual).toBe(false);
    await servico.ciclo(t('16:00'));
    // A Rede Minas do fim da manhã fica no ar até o item novo: nenhuma contingência no buraco.
    expect(noAr(servico.rt.vmix.chamadas)).toEqual([
      '14:00:00 noAr carregado:a:item corte pos:0',
      '14:30:00 noAr fixo:redeMinas corte pos:0',
      '16:00:00 noAr carregado:b:item corte pos:0',
    ]);
  });

  it('o registro do dia tem os dois trechos e o evento continuar', async () => {
    const servico = await subir(noSabado('13:45:00'));
    duracoes['D:\\b.mp4'] = 5 * MIN;
    const grade = await armada(servico, [A]);
    // De manhã o arquivo de A não carrega: o fato fica guardado, e A vai como falha.
    servico.rt.vmix.falharCarregar('D:\\a.mp4');
    await rodarAManha(servico);
    expect(servico.playout.dataEmAndamento).toBeNull();
    servico.teste.relogio.agora = t('15:20');
    expect((await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao })).status).toBe(200);

    await servico.ciclo(t('15:50'));
    await servico.ciclo(t('16:00'));
    servico.teste.relogio.agora = t('16:10');
    expect(servico.playout.dataEmAndamento).toBe(SABADO);

    const registro = await servico.teste.http.get(`/api/registro/${SABADO}`);
    expect(registro.status).toBe(200);
    expect(registro.body.itens).toMatchObject([
      { itemId: 'a', previstoInicio: '14:00:00', previstoFim: '14:30:00', desfecho: 'falhou' },
      { itemId: 'b', previstoInicio: '16:00:00', previstoFim: '16:05:00', noArDesde: '16:00:00', desfecho: 'ok' },
    ]);
    expect(registro.body.eventos).toContainEqual({
      em: '15:20:00',
      tipo: 'continuar',
      texto: '15h20 — grade de 12/12 continuada: 1 item a partir das 16h00',
    });
  });

  describe('recusas', () => {
    it('sem grade: 404', async () => {
      const servico = await subir(noSabado('15:20:00'));
      const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: 1 });
      expect(res.status).toBe(404);
      expect(res.body).toEqual(recusa(404, 'não há grade de sábado 12/12'));
    });

    it('sem versão: 400', async () => {
      const { servico } = await terminada();
      const res = await continuar(servico, { itens: [B()], gravacoes: [] });
      expect(res.status).toBe(400);
      expect(res.body).toEqual(recusa(400, 'versao: obrigatório (o número que veio com a grade)'));
    });

    it('não armada: 409', async () => {
      const servico = await subir(noSabado('15:20:00'));
      const grade = await rascunho(servico, [A]);
      const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
      expect(res.status).toBe(409);
      expect(res.body).toEqual(recusa(409, 'a grade de sábado 12/12 não está armada'));
    });

    it('outra data: 409, e nada muda', async () => {
      const servico = await subir(noSabado('13:00:00'));
      const grade = await armada(servico, [A], [], DOMINGO);
      const antes = await servico.grades.findOneByOrFail({ data: DOMINGO });
      const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao }, DOMINGO);
      expect(res.status).toBe(409);
      expect(res.body).toEqual(recusa(409, 'só a grade de hoje pode ser continuada'));
      expect(await servico.grades.findOneByOrFail({ data: DOMINGO })).toEqual(antes);
    });

    it('a de ontem às 00h10, ainda fechando: 409 (só a de hoje)', async () => {
      const servico = await subir(noSabado('23:15:00'));
      const grade = await armada(servico, [gravado('a', 'A', '23:30:00')]);
      servico.rt.vmix.falharNoAr('fixo:redeMinas');
      for (const hora of [t('23:20'), t('23:30'), h(`${DOMINGO} 00:00`), h(`${DOMINGO} 00:10`)]) {
        await servico.ciclo(hora);
      }
      expect(servico.playout.dataEmAndamento).toBe(SABADO);

      const corpo = { itens: [gravado('b', 'B', '23:50:00')], gravacoes: [], versao: grade.versao };
      const res = await continuar(servico, corpo);
      expect(res.status).toBe(409);
      expect(res.body).toEqual(recusa(409, 'só a grade de hoje pode ser continuada'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
    });

    it('versão velha: 409', async () => {
      const { servico, grade } = await terminada();
      const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao - 1 });
      expect(res.status).toBe(409);
      expect(res.body).toEqual(
        recusa(409, 'outra pessoa mudou a grade de sábado 12/12; recarregue a tela e refaça a mudança'),
      );
    });

    it('ainda não terminou (por começar ou no ar): 409, e o motor fica com a grade dele', async () => {
      const servico = await subir(noSabado('13:00:00'));
      const grade = await armada(servico, [A]);
      const naoTerminou = recusa(
        409,
        'a grade de sábado 12/12 ainda não terminou; edite os itens que não começaram',
      );
      const corpo = { itens: [B()], gravacoes: [], versao: grade.versao };

      expect((await continuar(servico, corpo)).body).toEqual(naoTerminou);
      await rodarAManha(servico, []);
      servico.teste.relogio.agora = t('14:10');
      const res = await continuar(servico, corpo);
      expect(res.status).toBe(409);
      expect(res.body).toEqual(naoTerminou);
      expect(servico.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['a']);
    });

    it('ainda fechando fora do manual: 409 com o horário-limite, e o motor antigo segue', async () => {
      const { servico, grade } = await fechandoNoAutomatico();
      const antes = await guardada(servico);
      const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
      expect(res.status).toBe(409);
      expect(res.body).toEqual(
        recusa(
          409,
          'a grade de sábado 12/12 ainda está fechando (a Rede Minas no ar, os GCs fora e a gravação parada); tente ' +
            'de novo até 15h00, ou assuma o manual para fechar agora',
        ),
      );
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      expect(servico.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['a']);
      expect(await guardada(servico)).toEqual(antes);
      expect(await tiposDosEventos(servico)).not.toContain('continuar');
    });

    it('itens novos: vazios, id repetido, primeiro sem horário fixo, problemas do validarGrade (400)', async () => {
      const { servico, grade } = await terminada();
      const antes = await guardada(servico);
      const tentar = (itens: object[]) => continuar(servico, { itens, gravacoes: [], versao: grade.versao });

      const casos: Array<[object[], string]> = [
        [[], 'mande pelo menos um item novo para continuar a grade'],
        [[B(), { ...gravado('a', 'Outro A', '17:00:00') }], 'o item "Outro A" tem um id que a grade já usa'],
        [[B(null)], 'o primeiro item novo ("B") precisa de horário fixo'],
        [
          [B('16:00:00'), gravado('c', 'C', '15:59:00')],
          'item "c": horário fixo fora de ordem (precisa ser depois do horário fixo do item anterior)',
        ],
      ];
      for (const [itens, linha] of casos) {
        const res = await tentar(itens);
        expect(res.status).toBe(400);
        expect(res.body).toEqual(recusa(400, linha));
      }
      expect(await guardada(servico)).toEqual(antes);
      expect(midia.duracaoMs).not.toHaveBeenCalledWith('D:\\b.mp4');
    });

    it('primeiro antes do mínimo: 409 (no passado, agora, ou antes do fim do que foi ao ar)', async () => {
      const { servico, grade } = await terminada();
      const tentar = (horario: string) =>
        continuar(servico, { itens: [B(horario)], gravacoes: [], versao: grade.versao });

      for (const [horario, texto] of [
        ['15:00:00', '15h00'],
        ['15:20:00', '15h20'],
      ]) {
        const res = await tentar(horario);
        expect(res.status).toBe(409);
        expect(res.body).toEqual(
          recusa(409, `o primeiro item novo ("B") começa às ${texto}; ele precisa começar depois das 15h20`),
        );
      }

      // O relógio da máquina voltou para antes do fim, mas o motor já encerrou: o mínimo é o fim (14h30).
      servico.teste.relogio.agora = t('14:20');
      const antesDoFim = await tentar('14:25:00');
      expect(antesDoFim.status).toBe(409);
      expect(antesDoFim.body).toEqual(
        recusa(409, 'o primeiro item novo ("B") começa às 14h25; ele precisa começar depois das 14h30'),
      );
      expect((await tentar('14:30:00')).status).toBe(200);
    });

    it('gravação nova no passado: 409', async () => {
      const { servico, grade } = await terminada();
      for (const [horario, texto] of [
        ['15:00:00', '15h00'],
        ['15:20:00', '15h20'],
      ]) {
        const res = await continuar(servico, {
          itens: [B()],
          gravacoes: [{ horario, comando: 'iniciar' }],
          versao: grade.versao,
        });
        expect(res.status).toBe(409);
        expect(res.body).toEqual(recusa(409, `a gravação das ${texto} já passou`));
      }
    });

    it('arquivo que não congela: 422, como no armar', async () => {
      const { servico, grade } = await terminada();
      const res = await continuar(servico, {
        itens: [{ ...B(), origem: arquivo('D:\\sumiu.mp4') }],
        gravacoes: [],
        versao: grade.versao,
      });
      expect(res.status).toBe(422);
      expect(res.body).toEqual(recusa(422, '"B": o arquivo "D:\\sumiu.mp4" não existe'));
    });

    it('o item novo passa a começar no passado durante o ffprobe: 409 com o agora novo', async () => {
      const { servico, grade } = await terminada();
      servico.teste.relogio.agora = t('15:59');
      midia.duracaoMs.mockImplementationOnce(async () => {
        servico.teste.relogio.agora = t('16:01');
        return 30 * MIN;
      });
      const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
      expect(res.status).toBe(409);
      expect(res.body).toEqual(
        recusa(409, 'o primeiro item novo ("B") começa às 16h00; ele precisa começar depois das 16h01'),
      );
      expect(await tiposDosEventos(servico)).not.toContain('continuar');
      await servico.ciclo(t('16:01'));
      expect(servico.playout.dataEmAndamento).toBeNull();
    });
  });

  describe('o motor antigo ainda fechando no manual', () => {
    it('em manual, continuar fecha a grade anterior na hora; o motor do trecho novo nasce no automático', async () => {
      const { servico, grade } = await noManualFechando();
      const corpo = { itens: [B()], gravacoes: [], versao: grade.versao };

      // Uma continuação recusada (o arquivo não congela) não fecha o motor antigo.
      const recusada = await continuar(servico, { ...corpo, itens: [{ ...B(), origem: arquivo('D:\\sumiu.mp4') }] });
      expect(recusada.status).toBe(422);
      expect(servico.playout.dataEmAndamento).toBe(SABADO);

      const res = await continuar(servico, corpo);
      expect(res.status).toBe(200);
      expect(servico.playout.dataEmAndamento).toBeNull();
      expect(servico.playout.encerrou(SABADO)).toBe(false);
      expect(servico.playout.manualDesde(SABADO)).toBeNull();
      expect(await tiposDosEventos(servico)).toEqual(['armar', 'manual', 'aviso', 'continuar']);

      await servico.ciclo(t('15:50'));
      expect(servico.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['b']);
      expect(servico.playout.runtime.motor?.manual).toBe(false);
      await servico.ciclo(t('16:00'));
      expect(noAr(servico.rt.vmix.chamadas).at(-1)).toBe('16:00:00 noAr carregado:b:item corte pos:0');
      // O trecho novo manda o seu resumo no fim.
      await servico.ciclo(t('16:30'));
      expect(resumos(servico)).toHaveLength(2);
    });

    it('o operador retoma durante o ffprobe: 409 (ainda fechando), e o motor antigo não fecha', async () => {
      const { servico, grade } = await noManualFechando();
      midia.duracaoMs.mockImplementationOnce(async () => {
        await servico.playout.retomar(t('14:40'));
        return 30 * MIN;
      });
      const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
      expect(res.status).toBe(409);
      expect(res.body.message[0]).toMatch(/^a grade de sábado 12\/12 ainda está fechando /);
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      expect(servico.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['a']);
    });
  });

  it('reinício do serviço depois de continuar: o motor nasce do trecho novo, no automático', async () => {
    const banco = join(pasta, 'playout.sqlite');
    const { servico: primeiro, grade } = await noManualFechando(banco);
    expect((await continuar(primeiro, { itens: [B()], gravacoes: [], versao: grade.versao })).status).toBe(200);
    await fechar(primeiro);

    const segundo = await subir(noSabado('15:40:00'), banco);
    await segundo.ciclo(t('15:40'));
    expect(segundo.playout.dataEmAndamento).toBeNull();
    await segundo.ciclo(t('15:50'));
    expect(segundo.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['b']);
    expect(segundo.playout.runtime.motor?.manual).toBe(false);
    await segundo.ciclo(t('16:00'));
    expect(noAr(segundo.rt.vmix.chamadas)).toEqual(['16:00:00 noAr carregado:b:item corte pos:0']);
    // O resumo da manhã não conta: o trecho novo manda o seu.
    await segundo.ciclo(t('16:30'));
    expect(resumos(segundo)).toHaveLength(1);
  });

  describe('desfazer a continuação e reiniciar antes de a grade da manhã fechar pelo prazo', () => {
    /** A grade de A terminada em manual, continuada às 14h40 (o motor da manhã fecha na hora) com B às 16h00. */
    async function continuadaNoManual(banco: string): Promise<{ servico: Servico; versao: number }> {
      const { servico, grade } = await noManualFechando(banco);
      const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
      expect(res.status).toBe(200);
      expect(servico.playout.dataEmAndamento).toBeNull();
      return { servico, versao: res.body.versao };
    }
    const desfazer = (servico: Servico, versao: number) =>
      servico.teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A], gravacoes: [], versao });

    /** O motor da manhã, depois do reinício: no manual, sem mexer no ar e sem mandar o resumo de novo. */
    async function manhaNoManual(segundo: Servico): Promise<void> {
      await segundo.ciclo(t('14:50'));
      expect(noAr(segundo.rt.vmix.chamadas)).toEqual([]);
      expect(resumos(segundo)).toEqual([]);
      expect(segundo.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['a']);
      expect(segundo.playout.runtime.motor?.manual).toBe(true);
      await segundo.ciclo(t('14:55'));
      expect(noAr(segundo.rt.vmix.chamadas)).toEqual([]);
      expect(resumos(segundo)).toEqual([]);
    }

    it('desfazer e depois reiniciar: o motor da manhã volta no manual, como sem a continuação', async () => {
      const banco = join(pasta, 'playout.sqlite');
      const { servico: primeiro, versao } = await continuadaNoManual(banco);
      primeiro.teste.relogio.agora = t('14:45');
      expect((await desfazer(primeiro, versao)).status).toBe(200);
      const [continuou, desfez] = (await primeiro.eventos.find({ order: { id: 'ASC' } })).filter(
        (e) => e.tipo === 'continuar',
      );
      expect(continuou.chave).toBeNull();
      expect(desfez).toMatchObject({
        chave: 'continuar:desfeita',
        texto: '14h45 — continuação da grade de 12/12 desfeita',
      });
      await fechar(primeiro);

      await manhaNoManual(await subir(noSabado('14:50:00'), banco));
    });

    it('reiniciar e depois desfazer: o mesmo', async () => {
      const banco = join(pasta, 'playout.sqlite');
      const { servico: primeiro, versao } = await continuadaNoManual(banco);
      await fechar(primeiro);

      const segundo = await subir(noSabado('14:45:00'), banco);
      await segundo.ciclo(t('14:45'));
      expect(segundo.playout.dataEmAndamento).toBeNull();
      expect((await desfazer(segundo, versao)).status).toBe(200);
      await manhaNoManual(segundo);
    });

    it('o evento do desfazer que não grava: 500, e o desfazer vale no banco e no runtime', async () => {
      const { servico, versao } = await continuadaNoManual(join(pasta, 'playout.sqlite'));
      servico.teste.relogio.agora = t('14:45');
      jest
        .spyOn(servico.teste.app.get(EventosService), 'registrar')
        .mockRejectedValueOnce(new Error('SQLITE_FULL: database or disk is full'));
      const res = await desfazer(servico, versao);
      expect(res.status).toBe(500);
      expect(res.body).toEqual(
        recusa(
          500,
          'a continuação foi desfeita, mas isso não foi gravado: se o serviço reiniciar logo, a grade pode voltar ao ' +
            'automático',
        ),
      );
      expect((await guardada(servico)).trechos).toEqual([]);
      for (const hora of ['15:50', '16:00']) await servico.ciclo(t(hora));
      expect(servico.playout.dataEmAndamento).toBeNull();
    });
  });

  it('a gravação da manhã sem parar não liga a gravação da tarde', async () => {
    const servico = await subir(noSabado('13:45:00'));
    const grade = await armada(servico, [A], [{ horario: '08:00:00', comando: 'iniciar' }]);
    // A gravação nunca para: o motor da manhã só desiste no prazo, 30 min depois do fim.
    await rodarAManha(servico, ['14:30', '15:00']);
    expect(servico.playout.dataEmAndamento).toBeNull();
    servico.teste.relogio.agora = t('15:20');

    const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
    expect(res.status).toBe(200);
    expect(res.body.gravacoes).toEqual([{ horario: '08:00:00', comando: 'iniciar' }]);
    for (const hora of ['15:50', '16:00', '16:15']) await servico.ciclo(t(hora));
    expect(servico.playout.runtime.motor?.grade.acoesGravacao).toEqual([]);
    const iniciar = servico.rt.vmix.chamadas.filter((c) => c.endsWith('gravacao iniciar'));
    expect(iniciar).toEqual(['13:50:00 gravacao iniciar']);
  });

  it('as gravações novas vão ao trecho novo', async () => {
    const { servico, grade } = await terminada();
    const gravacoes = [
      { horario: '15:58:00', comando: 'iniciar' },
      { horario: '17:00:00', comando: 'parar' },
    ];
    const res = await continuar(servico, { itens: [B()], gravacoes, versao: grade.versao });
    expect(res.status).toBe(200);
    expect(res.body.gravacoes).toEqual(gravacoes);
    await servico.ciclo(t('15:50'));
    expect(servico.playout.runtime.motor?.grade.acoesGravacao).toEqual([
      { horario: t('15:58'), comando: 'iniciar' },
      { horario: t('17:00'), comando: 'parar' },
    ]);
  });

  it('continuar uma continuação: três trechos no dia, e o terceiro vai ao ar', async () => {
    const { servico, grade } = await terminada();
    const segunda = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
    expect(segunda.status).toBe(200);
    for (const hora of ['15:50', '16:00', '16:30']) await servico.ciclo(t(hora));
    expect(servico.playout.dataEmAndamento).toBeNull();

    servico.teste.relogio.agora = t('17:00');
    const terceira = await continuar(servico, {
      itens: [gravado('c', 'C', '18:00:00')],
      gravacoes: [],
      versao: segunda.body.versao,
    });
    expect(terceira.status).toBe(200);
    expect(terceira.body.itens.map((item: { id: string }) => item.id)).toEqual(['a', 'b', 'c']);
    expect(terceira.body.trechos).toEqual([
      { primeiroItemId: 'b', abertoEm: t('15:20') },
      { primeiroItemId: 'c', abertoEm: t('17:00') },
    ]);

    for (const hora of ['17:50', '18:00']) await servico.ciclo(t(hora));
    expect(servico.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['c']);
    expect(noAr(servico.rt.vmix.chamadas)).toEqual([
      '14:00:00 noAr carregado:a:item corte pos:0',
      '14:30:00 noAr fixo:redeMinas corte pos:0',
      '16:00:00 noAr carregado:b:item corte pos:0',
      '16:30:00 noAr fixo:redeMinas corte pos:0',
      '18:00:00 noAr carregado:c:item corte pos:0',
    ]);
    expect((await textosDosEventos(servico)).filter((e) => e.startsWith('continuar'))).toEqual([
      'continuar: 15h20 — grade de 12/12 continuada: 1 item a partir das 16h00',
      'continuar: 17h00 — grade de 12/12 continuada: 1 item a partir das 18h00',
    ]);
  });

  it('o evento que não grava: 500, e a continuação vale no banco e no runtime', async () => {
    const { servico, grade } = await terminada();
    jest
      .spyOn(servico.teste.app.get(EventosService), 'registrar')
      .mockRejectedValueOnce(new Error('SQLITE_FULL: database or disk is full'));
    const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
    expect(res.status).toBe(500);
    expect(res.body).toEqual(
      recusa(
        500,
        'a grade foi continuada, mas isso não foi gravado: se o serviço reiniciar antes do primeiro item novo, ela ' +
          'pode voltar ao manual',
      ),
    );
    expect((await guardada(servico)).trechos).toEqual([{ primeiroItemId: 'b', abertoEm: t('15:20') }]);
    await servico.ciclo(t('15:50'));
    expect(servico.playout.runtime.motor?.grade.itens.map((item) => item.id)).toEqual(['b']);
  });

  it('a gravação da grade que falha: 500, e o runtime volta ao trecho encerrado', async () => {
    const { servico, grade } = await terminada();
    jest.spyOn(servico.grades, 'update').mockRejectedValueOnce(new Error('disco cheio'));
    const res = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
    expect(res.status).toBe(500);
    expect((await guardada(servico)).trechos).toEqual([]);
    expect(servico.playout.encerrou(SABADO)).toBe(true);
    await servico.ciclo(t('15:50'));
    expect(servico.playout.dataEmAndamento).toBeNull();
  });

  describe('estadoDaContinuacao', () => {
    it('não armada, outra data, ainda não terminou e fechando fora do manual: o motivo da recusa', async () => {
      const servico = await subir(noSabado('13:00:00'));
      await rascunho(servico, [A]);
      expect(await servico.armada.estadoDaContinuacao(SABADO)).toEqual({
        pode: false,
        motivo: 'a grade de sábado 12/12 não está armada',
      });
      await armada(servico, [A], [], DOMINGO);
      expect(await servico.armada.estadoDaContinuacao(DOMINGO)).toEqual({
        pode: false,
        motivo: 'só a grade de hoje pode ser continuada',
      });

      const { servico: fechando } = await fechandoNoAutomatico();
      fechando.teste.relogio.agora = t('14:20');
      expect(await fechando.armada.estadoDaContinuacao(SABADO)).toEqual({
        pode: false,
        motivo: 'a grade de sábado 12/12 ainda não terminou; edite os itens que não começaram',
      });
      fechando.teste.relogio.agora = t('14:40');
      expect(await fechando.armada.estadoDaContinuacao(SABADO)).toEqual({
        pode: false,
        motivo:
          'a grade de sábado 12/12 ainda está fechando (a Rede Minas no ar, os GCs fora e a gravação parada); tente ' +
          'de novo até 15h00, ou assuma o manual para fechar agora',
      });
    });

    it('em manual fechando: pode, e fecha o manual', async () => {
      const { servico } = await noManualFechando();
      expect(await servico.armada.estadoDaContinuacao(SABADO)).toEqual({
        pode: true,
        fechaOManual: true,
        minimo: t('14:40'),
        terminouEm: t('14:30'),
      });
      // Só lê: o motor antigo segue vivo.
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
    });

    it('terminada: pode, sem fechar nada; terminou no fim, que é o mínimo se o relógio está antes', async () => {
      const { servico } = await terminada();
      expect(await servico.armada.estadoDaContinuacao(SABADO)).toEqual({
        pode: true,
        fechaOManual: false,
        minimo: t('15:20'),
        terminouEm: t('14:30'),
      });
      servico.teste.relogio.agora = t('14:20');
      expect(await servico.armada.estadoDaContinuacao(SABADO)).toEqual({
        pode: true,
        fechaOManual: false,
        minimo: t('14:30'),
        terminouEm: t('14:30'),
      });
    });
  });

  describe('editar, desfazer e ler a grade continuada', () => {
    /** A grade de A continuada às 15h20 com `itens` (B às 16h00, se nada for dito); o relógio às 15h20. */
    async function continuada(
      itens: object[] = [B()],
      banco?: string,
    ): Promise<{ servico: Servico; grade: GradeSalva }> {
      const { servico, grade } = await terminada(banco);
      const res = await continuar(servico, { itens, gravacoes: [], versao: grade.versao });
      expect(res.status).toBe(200);
      return { servico, grade: res.body as GradeSalva };
    }

    const editar = (servico: Servico, itens: object[], versao: number, gravacoes: object[] = []) =>
      servico.teste.http.put(`/api/grades/${SABADO}`).send({ itens, gravacoes, versao });
    const idsNoMotor = (servico: Servico) => servico.playout.runtime.motor?.grade.itens.map((item) => item.id);
    const fase = async (servico: Servico) => (await servico.teste.http.get('/api/no-ar').expect(200)).body.fase;
    const C = (horario: string | null = '17:00:00') => gravado('c', 'C', horario);
    /** As gravações da manhã: a de A, iniciada antes dele e parada às 14h20. */
    const MANHA = [
      { horario: '13:58:00', comando: 'iniciar' },
      { horario: '14:20:00', comando: 'parar' },
    ];

    /** A grade de A com as gravações da manhã, que foi ao ar e encerrou; continuada às 15h20 com `itens`. */
    async function continuadaComGravacoes(
      itens: object[],
      gravacoes: object[],
    ): Promise<{ servico: Servico; grade: GradeSalva }> {
      const servico = await subir(noSabado('13:45:00'));
      const armadaDeManha = await armada(servico, [A], MANHA);
      await rodarAManha(servico, ['14:20', '14:30']);
      expect(servico.playout.dataEmAndamento).toBeNull();
      servico.teste.relogio.agora = t('15:20');
      const res = await continuar(servico, { itens, gravacoes, versao: armadaDeManha.versao });
      expect(res.status).toBe(200);
      return { servico, grade: res.body as GradeSalva };
    }

    it('editar a continuação antes de começar troca o item novo', async () => {
      const { servico, grade } = await continuada();
      servico.teste.relogio.agora = t('15:30');
      const antes = await editar(servico, [A, B('16:10:00')], grade.versao);
      expect(antes.status).toBe(200);
      expect(antes.body.itens).toMatchObject([{ id: 'a' }, { id: 'b', inicio: { tipo: 'fixo', horario: '16:10:00' } }]);
      expect(antes.body.trechos).toEqual(grade.trechos);
      expect(doBanco(await guardada(servico))).toEqual(antes.body);
      await servico.ciclo(t('15:50'));
      expect(servico.playout.dataEmAndamento).toBeNull();

      // O motor do trecho já nasceu, no preparo: ele recebe a troca.
      await servico.ciclo(t('16:00'));
      expect(idsNoMotor(servico)).toEqual(['b']);
      servico.teste.relogio.agora = t('16:02');
      const noPreparo = await editar(servico, [A, B('16:10:00'), C(null)], antes.body.versao);
      expect(noPreparo.status).toBe(200);
      expect(idsNoMotor(servico)).toEqual(['b', 'c']);
      await servico.ciclo(t('16:10'));
      expect(noAr(servico.rt.vmix.chamadas).at(-1)).toBe('16:10:00 noAr carregado:b:item corte pos:0');
    });

    it('mudar um item que já foi ao ar é 409', async () => {
      const { servico, grade } = await continuada();
      const antes = await guardada(servico);
      for (const itens of [[{ ...A, nome: 'A de novo' }, B()], [{ ...A, inicio: inicioEm('14:05:00') }, B()], [B()]]) {
        const res = await editar(servico, itens, grade.versao);
        expect(res.status).toBe(409);
        expect(res.body).toEqual(recusa(409, 'o item "A" é de uma parte da grade que já terminou'));
      }
      expect(await guardada(servico)).toEqual(antes);
      expect(await tiposDosEventos(servico)).not.toContain('edicao');
    });

    it('mudar uma gravação da manhã é 409', async () => {
      const { servico, grade } = await continuadaComGravacoes([B()], []);
      const antes = await guardada(servico);

      const casos: Array<[object[], string]> = [
        // A que parou a gravação da manhã sumiu.
        [[MANHA[0]], '14h20'],
        // Uma nova, antes de o trecho de B abrir (15h20).
        [[...MANHA, { horario: '15:00:00', comando: 'iniciar' }], '15h00'],
      ];
      for (const [gravacoes, horario] of casos) {
        const res = await editar(servico, [A, B()], grade.versao, gravacoes);
        expect(res.status).toBe(409);
        expect(res.body).toEqual(recusa(409, `a gravação das ${horario} é de uma parte da grade que já terminou`));
      }
      expect(await guardada(servico)).toEqual(antes);

      // As da manhã iguais, e novas no trecho de B: vale.
      const novas = [
        { horario: '15:58:00', comando: 'iniciar' },
        { horario: '16:40:00', comando: 'parar' },
      ];
      const ok = await editar(servico, [A, B()], grade.versao, [...MANHA, ...novas]);
      expect(ok.status).toBe(200);
      expect(ok.body.gravacoes).toEqual([...MANHA, ...novas]);
    });

    it('um item novo no meio dos que já foram ao ar é 409', async () => {
      const servico = await subir(noSabado('13:45:00'));
      // A às 14h00 e C em seguida, até as 15h00.
      const grade = await armada(servico, [A, C(null)]);
      await rodarAManha(servico, ['14:30', '15:00']);
      expect(servico.playout.dataEmAndamento).toBeNull();
      servico.teste.relogio.agora = t('15:20');
      const continuada = await continuar(servico, { itens: [B()], gravacoes: [], versao: grade.versao });
      expect(continuada.status).toBe(200);

      const res = await editar(servico, [A, gravado('x', 'X', null), C(null), B()], continuada.body.versao);
      expect(res.status).toBe(409);
      expect(res.body).toEqual(recusa(409, 'o item "C" é de uma parte da grade que já terminou'));
    });

    it('o item que foi ao ar guardado sem um campo que a leitura de hoje preenche não impede a edição', async () => {
      const { servico, grade } = await continuada();
      // Uma linha antiga, de antes de a transição ter padrão: a tela manda A com a transição de corte.
      const linha = await guardada(servico);
      const { transicao: _transicao, ...antigo } = linha.itens[0];
      await servico.grades.update({ data: SABADO }, { itens: [antigo as ItemDia, ...linha.itens.slice(1)] });

      const res = await editar(servico, [A, B('16:10:00')], grade.versao);
      expect(res.status).toBe(200);
      expect(res.body.itens[0]).toEqual(antigo);
    });

    it('tirar o primeiro item novo faz o seguinte ser o primeiro', async () => {
      const { servico, grade } = await continuada([B(), C()]);
      servico.teste.relogio.agora = t('15:30');
      const res = await editar(servico, [A, C()], grade.versao);
      expect(res.status).toBe(200);
      expect(res.body.itens.map((item: { id: string }) => item.id)).toEqual(['a', 'c']);
      expect(res.body.trechos).toEqual([{ primeiroItemId: 'c', abertoEm: t('15:20') }]);
      expect(doBanco(await guardada(servico))).toEqual(res.body);

      await servico.ciclo(t('15:50'));
      expect(servico.playout.dataEmAndamento).toBeNull();
      await servico.ciclo(t('16:50'));
      expect(idsNoMotor(servico)).toEqual(['c']);
      await servico.ciclo(t('17:00'));
      expect(noAr(servico.rt.vmix.chamadas)).toEqual([
        '14:00:00 noAr carregado:a:item corte pos:0',
        '14:30:00 noAr fixo:redeMinas corte pos:0',
        '17:00:00 noAr carregado:c:item corte pos:0',
      ]);
    });

    it('tirar o primeiro item novo com o motor no preparo: ele passa a esperar o seguinte', async () => {
      const { servico, grade } = await continuada([B(), C()]);
      await servico.ciclo(t('15:50'));
      expect(idsNoMotor(servico)).toEqual(['b', 'c']);
      servico.teste.relogio.agora = t('15:52');
      const res = await editar(servico, [A, C()], grade.versao);
      expect(res.status).toBe(200);
      expect(res.body.trechos).toEqual([{ primeiroItemId: 'c', abertoEm: t('15:20') }]);
      expect(idsNoMotor(servico)).toEqual(['c']);

      for (const hora of ['16:00', '17:00', '17:30']) await servico.ciclo(t(hora));
      expect(noAr(servico.rt.vmix.chamadas).slice(2)).toEqual([
        '17:00:00 noAr carregado:c:item corte pos:0',
        '17:30:00 noAr fixo:redeMinas corte pos:0',
      ]);
      expect(servico.playout.dataEmAndamento).toBeNull();
      expect(servico.playout.encerrou(SABADO)).toBe(true);
    });

    it('tirar o primeiro item novo quando o seguinte não tem horário fixo: 400', async () => {
      const { servico, grade } = await continuada([B(), C(null)]);
      const antes = await guardada(servico);
      const res = await editar(servico, [A, C(null)], grade.versao);
      expect(res.status).toBe(400);
      expect(res.body).toEqual(
        recusa(400, 'item "c": o primeiro item da grade precisa ter horário fixo (não pode ser "emSeguida")'),
      );
      expect(await guardada(servico)).toEqual(antes);
    });

    it('tirar todos os itens novos antes do preparo desfaz a continuação', async () => {
      const { servico, grade } = await continuada();
      servico.teste.relogio.agora = t('15:30');
      expect(await fase(servico)).toBe('antes');

      const res = await editar(servico, [A], grade.versao);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        data: SABADO,
        armada: true,
        itens: [{ id: 'a', congelado: { tipo: 'gravado' } }],
        gravacoes: [],
        trechos: [],
      });
      expect(res.body.versao).toBeGreaterThan(grade.versao);
      expect(doBanco(await guardada(servico))).toEqual(res.body);
      expect(servico.playout.encerrou(SABADO)).toBe(true);
      expect(await fase(servico)).toBe('encerrada');
      expect((await textosDosEventos(servico)).filter((e) => e.startsWith('continuar'))).toEqual([
        'continuar: 15h20 — grade de 12/12 continuada: 1 item a partir das 16h00',
        'continuar: 15h30 — continuação da grade de 12/12 desfeita',
      ]);

      // Nenhum motor nasce no preparo do item tirado.
      for (const hora of ['15:50', '16:00']) await servico.ciclo(t(hora));
      expect(servico.playout.dataEmAndamento).toBeNull();
      expect(noAr(servico.rt.vmix.chamadas)).toEqual([
        '14:00:00 noAr carregado:a:item corte pos:0',
        '14:30:00 noAr fixo:redeMinas corte pos:0',
      ]);

      // Desfeita, a grade pode ser continuada de novo.
      servico.teste.relogio.agora = t('16:05');
      const outra = await continuar(servico, { itens: [C()], gravacoes: [], versao: res.body.versao });
      expect(outra.status).toBe(200);
      expect(outra.body.trechos).toEqual([{ primeiroItemId: 'c', abertoEm: t('16:05') }]);
      await servico.ciclo(t('16:50'));
      expect(idsNoMotor(servico)).toEqual(['c']);
    });

    it('desfazer leva junto as gravações do trecho desfeito, e as da manhã ficam', async () => {
      const { servico, grade } = await continuadaComGravacoes([B()], [{ horario: '15:58:00', comando: 'iniciar' }]);
      expect(grade.gravacoes).toEqual([...MANHA, { horario: '15:58:00', comando: 'iniciar' }]);
      servico.teste.relogio.agora = t('15:30');
      // A tela tirou o item novo e esqueceu a gravação dele.
      const res = await editar(servico, [A], grade.versao, grade.gravacoes);
      expect(res.status).toBe(200);
      expect(res.body.gravacoes).toEqual(MANHA);
      expect((await guardada(servico)).gravacoes).toEqual(MANHA);

      // Uma continuação depois não herda a gravação das 15h58.
      servico.teste.relogio.agora = t('15:40');
      const outra = await continuar(servico, { itens: [C()], gravacoes: [], versao: res.body.versao });
      expect(outra.status).toBe(200);
      expect(outra.body.gravacoes).toEqual(MANHA);
      await servico.ciclo(t('16:50'));
      expect(idsNoMotor(servico)).toEqual(['c']);
      expect(servico.playout.runtime.motor?.grade.acoesGravacao).toEqual([]);
    });

    it('tirar todos no preparo é 409', async () => {
      const { servico, grade } = await continuada();
      await servico.ciclo(t('15:50'));
      expect(idsNoMotor(servico)).toEqual(['b']);
      servico.teste.relogio.agora = t('15:52');
      const antes = await guardada(servico);

      const res = await editar(servico, [A], grade.versao);
      expect(res.status).toBe(409);
      expect(res.body).toEqual(
        recusa(409, 'a continuação já está no preparo; para ela não ir ao ar, use Assumir manual'),
      );
      expect(await guardada(servico)).toEqual(antes);
      expect(idsNoMotor(servico)).toEqual(['b']);
      expect((await tiposDosEventos(servico)).filter((tipo) => tipo === 'continuar')).toHaveLength(1);
    });

    it('tirar todos depois que o item novo começou, ou terminou: 409, e ele fica na grade', async () => {
      const { servico, grade } = await continuada();
      for (const hora of ['15:50', '16:00']) await servico.ciclo(t(hora));
      servico.teste.relogio.agora = t('16:05');
      const noAr = await editar(servico, [A], grade.versao);
      expect(noAr.status).toBe(409);
      expect(noAr.body).toEqual(recusa(409, '"B" já começou e não pode mudar'));

      await servico.ciclo(t('16:30'));
      expect(servico.playout.dataEmAndamento).toBeNull();
      servico.teste.relogio.agora = t('16:40');
      const terminou = await editar(servico, [A], grade.versao);
      expect(terminou.status).toBe(409);
      expect(terminou.body).toEqual(recusa(409, 'a grade de sábado 12/12 já terminou e não pode mais ser editada'));
      expect((await guardada(servico)).itens.map((item) => item.id)).toEqual(['a', 'b']);
    });

    it('reescolher um item do trecho encerrado é 409', async () => {
      const { servico } = await continuada();
      const antes = await guardada(servico);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/itens/a/reescolher`).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual(recusa(409, 'o item "A" é de uma parte da grade que já terminou'));
      expect(await guardada(servico)).toEqual(antes);
    });

    it('GET /api/grades/:data traz se a grade pode ser continuada', async () => {
      const continuacao = async (servico: Servico) =>
        (await servico.teste.http.get(`/api/grades/${SABADO}`).expect(200)).body.continuacao;

      const cedo = await subir(noSabado('13:00:00'));
      await armada(cedo, [A]);
      expect(await continuacao(cedo)).toEqual({
        pode: false,
        motivo: 'a grade de sábado 12/12 ainda não terminou; edite os itens que não começaram',
      });
      const { servico: noManual } = await noManualFechando();
      expect(await continuacao(noManual)).toEqual({
        pode: true,
        fechaOManual: true,
        minimo: t('14:40'),
        terminouEm: t('14:30'),
      });
      const { servico: terminou } = await terminada();
      expect(await continuacao(terminou)).toEqual({
        pode: true,
        fechaOManual: false,
        minimo: t('15:20'),
        terminouEm: t('14:30'),
      });
    });

    it('a prévia da grade continuada é só a do trecho atual', async () => {
      const { servico } = await continuada();
      const res = await servico.teste.http.get(`/api/grades/${SABADO}`);
      expect(res.status).toBe(200);
      expect(res.body.grade.itens.map((item: { id: string }) => item.id)).toEqual(['a', 'b']);
      expect(res.body.previa.map((previa: { itemId: string }) => previa.itemId)).toEqual(['b']);
    });

    it('o plano da grade continuada não tem contingência entre o fim de A e as 16h00', async () => {
      const { servico } = await continuada();
      const res = await servico.teste.http.get(`/api/grades/${SABADO}/plano`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        data: SABADO,
        itens: [
          { itemId: 'a', inicio: t('14:00'), fim: t('14:30') },
          { itemId: 'b', inicio: t('16:00'), fim: t('16:30') },
        ],
        contingencias: [],
        conflitos: [],
        problemas: [],
      });
    });
  });
});
