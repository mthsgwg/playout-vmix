import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Registrador } from '../adaptadores/registrador';
import { GradeEntidade } from '../grades/grade.entity';
import { dataDe, instante } from '../grades/horarios';
import { ModeloEntidade } from '../grades/modelo.entity';
import { ItemDia, ItemModelo, ItemModeloGravado, Trecho } from '../grades/tipos';
import { SistemaDeArquivos } from '../midia/arquivos';
import { LeitorDeMidia } from '../midia/leitor-de-midia';
import { Aviso, Instante, PortaAvisos } from '../motor';
import { ConfigPlayout, lerConfig } from '../runtime/config';
import { criarApp } from '../servico/app';
import { DependenciasServico } from '../servico/dependencias';
import { Evento } from '../servico/evento.entity';
import { EventosService } from '../servico/eventos.service';
import { AppDeTeste, criarAppDeTeste, semACentralDesligada } from '../servico/testes/app-de-teste';
import { criarRuntimeDeTeste } from '../servico/testes/runtime-de-teste';
import { Calendario, chaveDaTarefa, tarefasEm } from './agenda';
import { AgendaService, INTERVALO_DA_AGENDA_MS } from './agenda.service';
import { ResultadoConferencia } from './conferencia';
import { ConferenciaService } from './conferencia.service';
import { textoDaConferencia } from './textos';

const QUINTA = '2026-12-10';
const SEXTA = '2026-12-11';
const SABADO = '2026-12-12';
const DOMINGO = '2026-12-13';
const SEGUNDA = '2026-12-14';
const MIN = 60_000;

/** Um horário de Brasília numa data, como instante. */
const em = (data: string, horario: string): Instante => instante(data, horario);
const iso = (data: string, horario: string): string => `${data}T${horario}-03:00`;

describe('agenda: as tarefas de um instante', () => {
  const calendario = (dias: Calendario['dias'], semanal = { diaSemana: 5, horario: '18:00' }): Calendario => ({
    semanal,
    dias,
  });
  const dia = (data: string, primeiro: string, armada: boolean): Calendario['dias'][number] => ({
    data,
    primeiro: em(data, primeiro),
    armada,
  });

  it('sexta 18:00: semanal com as datas do fim de semana', () => {
    const cal = calendario([dia(SEXTA, '08:00:00', true), dia(SABADO, '10:00:00', true), dia(DOMINGO, '09:00:00', false)]);
    expect(tarefasEm(em(SEXTA, '18:00:00'), cal)).toEqual([
      { tipo: 'semanal', em: em(SEXTA, '18:00:00'), datas: [SABADO, DOMINGO] },
    ]);
  });

  it('semanal só no dia da semana configurado, e as datas saem em ordem e só as depois de hoje', () => {
    const cal = calendario([dia(DOMINGO, '09:00:00', true), dia(SEXTA, '08:00:00', true), dia(SABADO, '10:00:00', true)]);
    expect(tarefasEm(em(QUINTA, '18:00:00'), cal)).toEqual([]);
    expect(tarefasEm(em(SABADO, '18:00:00'), cal)).toEqual([]);
    const [semanal] = tarefasEm(em(SEXTA, '18:00:00'), cal);
    expect(semanal).toMatchObject({ tipo: 'semanal', datas: [SABADO, DOMINGO] });
    // Outro dia e outro horário: o que a configuração disser.
    const aoMeioDia = tarefasEm(em(SABADO, '12:30:00'), calendario(cal.dias, { diaSemana: 6, horario: '12:30' }));
    expect(aoMeioDia).toEqual([{ tipo: 'semanal', em: em(SABADO, '12:30:00'), datas: [DOMINGO] }]);
  });

  it('janela de 10 min: 18:09 vale, 18:10 não', () => {
    const cal = calendario([dia(SEXTA, '08:00:00', true), dia(SABADO, '10:00:00', true)]);
    const semanal = { tipo: 'semanal', em: em(SEXTA, '18:00:00'), datas: [SABADO] };
    expect(tarefasEm(em(SEXTA, '17:59:59') + 999, cal)).toEqual([]);
    expect(tarefasEm(em(SEXTA, '18:00:00'), cal)).toEqual([semanal]);
    expect(tarefasEm(em(SEXTA, '18:09:00'), cal)).toEqual([semanal]);
    expect(tarefasEm(em(SEXTA, '18:09:59') + 999, cal)).toEqual([semanal]);
    expect(tarefasEm(em(SEXTA, '18:10:00'), cal)).toEqual([]);
  });

  it('1 h antes do primeiro item de uma grade armada', () => {
    const cal = calendario([dia(SABADO, '10:00:00', true), dia(DOMINGO, '09:00:00', true)]);
    const antes = { tipo: 'antes', em: em(SABADO, '09:00:00'), data: SABADO };
    expect(tarefasEm(em(SABADO, '08:59:59') + 999, cal)).toEqual([]);
    expect(tarefasEm(em(SABADO, '09:00:00'), cal)).toEqual([antes]);
    expect(tarefasEm(em(SABADO, '09:09:59') + 999, cal)).toEqual([antes]);
    expect(tarefasEm(em(SABADO, '09:10:00'), cal)).toEqual([]);
  });

  it('grade não armada: a tarefa naoArmada leva o primeiro item', () => {
    const cal = calendario([dia(SABADO, '10:00:00', false), dia(DOMINGO, '09:00:00', true)]);
    expect(tarefasEm(em(SABADO, '09:00:00'), cal)).toEqual([
      { tipo: 'naoArmada', em: em(SABADO, '09:00:00'), data: SABADO, primeiro: em(SABADO, '10:00:00') },
    ]);
  });

  it('dois dias na mesma hora: uma tarefa de cada, na ordem dos dias', () => {
    const cal = calendario([dia(SABADO, '10:00:00', true), dia(SABADO, '10:00:00', false)]);
    expect(tarefasEm(em(SABADO, '09:00:00'), cal).map((t) => t.tipo)).toEqual(['antes', 'naoArmada']);
  });

  it('primeiro item logo depois da meia-noite: a conferência é na noite do dia anterior', () => {
    const cal = calendario([dia(SEXTA, '08:00:00', true), dia(SABADO, '00:30:00', true)]);
    expect(tarefasEm(em(SEXTA, '23:30:00'), cal)).toEqual([
      { tipo: 'antes', em: em(SEXTA, '23:30:00'), data: SABADO },
    ]);
  });

  it('sem dias: só a semanal (sem datas), e nada fora dela', () => {
    const cal = calendario([]);
    expect(tarefasEm(em(SEXTA, '18:00:00'), cal)).toEqual([{ tipo: 'semanal', em: em(SEXTA, '18:00:00'), datas: [] }]);
    expect(tarefasEm(em(SABADO, '09:00:00'), cal)).toEqual([]);
  });

  it('grade continuada: a tarefa antes é do trecho atual, e leva o primeiro item dele', () => {
    const cal = calendario([{ ...dia(SABADO, '17:00:00', true), trecho: 'tarde' }]);
    expect(tarefasEm(em(SABADO, '16:00:00'), cal)).toEqual([
      { tipo: 'antes', em: em(SABADO, '16:00:00'), data: SABADO, trecho: 'tarde' },
    ]);
  });

  it('a chave da tarefa: tipo e data', () => {
    expect(chaveDaTarefa({ tipo: 'semanal', em: em(SEXTA, '18:00:00'), datas: [SABADO, DOMINGO] })).toBe(
      'agenda:semanal:2026-12-11',
    );
    expect(chaveDaTarefa({ tipo: 'antes', em: em(SABADO, '09:00:00'), data: SABADO })).toBe('agenda:antes:2026-12-12');
    expect(
      chaveDaTarefa({ tipo: 'naoArmada', em: em(SABADO, '09:00:00'), data: SABADO, primeiro: em(SABADO, '10:00:00') }),
    ).toBe('agenda:naoArmada:2026-12-12');
    // A da grade continuada leva o trecho: a da manhã, já feita, não a impede.
    expect(chaveDaTarefa({ tipo: 'antes', em: em(SABADO, '16:00:00'), data: SABADO, trecho: 'tarde' })).toBe(
      'agenda:antes:2026-12-12#tarde',
    );
  });
});


describe('agenda: o serviço', () => {
  // O mundo de fora, falso: nenhum teste chega ao disco, ao ffprobe, ao vMix, ao NTV-GC nem à central de avisos.
  const avisos = { enviar: jest.fn<Promise<void>, [Aviso, string]>() } satisfies PortaAvisos;
  const arquivos = {
    info: jest.fn(async (caminho: string) => {
      throw new Error(`o arquivo "${caminho}" não existe`);
    }),
    listar: jest.fn(async (caminho: string) => {
      throw new Error(`a pasta "${caminho}" não existe`);
    }),
    espacoLivre: jest.fn(async () => 200 * 1024 ** 3),
  } satisfies SistemaDeArquivos;
  const midia = { duracaoMs: jest.fn(async () => 30 * MIN) } satisfies LeitorDeMidia;

  const linhasDoLog: string[] = [];
  const log: Registrador = { info: (m) => linhasDoLog.push(m), erro: (m) => linhasDoLog.push(m) };
  const dependencias = (): Partial<DependenciasServico> => ({ log, arquivos, midia, avisos });

  let pasta: string;
  let banco: string;
  const abertos: AppDeTeste[] = [];
  const comLacos: INestApplication[] = [];

  beforeEach(async () => {
    jest.clearAllMocks();
    linhasDoLog.length = 0;
    avisos.enviar.mockResolvedValue(undefined);
    pasta = await mkdtemp(join(tmpdir(), 'agenda-'));
    banco = join(pasta, 'playout.sqlite');
  });

  afterEach(async () => {
    for (const aberto of abertos.splice(0)) await aberto.fechar().catch(() => undefined);
    for (const app of comLacos.splice(0)) await app.close().catch(() => undefined);
    jest.restoreAllMocks();
    await rm(pasta, { recursive: true, force: true });
  });

  const jornal = (horario: string | null): ItemModeloGravado => ({
    id: 'jornal',
    nome: 'Jornal',
    tipo: 'gravado',
    inicio: horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario },
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    origem: { tipo: 'arquivo', caminho: 'D:\\jornal.mp4' },
  });
  const jornalDoDia = (horario: string, armada: boolean): ItemDia => ({
    ...jornal(horario),
    congelado: armada
      ? {
          tipo: 'gravado',
          arquivo: { caminho: 'D:\\jornal.mp4', modificadoEm: em(QUINTA, '10:00:00'), tamanho: 1000, duracaoMs: 30 * MIN },
        }
      : null,
  });

  interface Servico {
    agenda: AgendaService;
    conferencia: ConferenciaService;
    /** Os eventos gravados, na ordem. */
    eventos(): Promise<Evento[]>;
    /** O modelo do dia da semana (0 = domingo ... 6 = sábado). */
    modelo(diaSemana: number, itens?: ItemModelo[]): Promise<void>;
    grade(data: string, armada: boolean, itens?: ItemDia[], trechos?: Trecho[]): Promise<void>;
  }

  /** As peças de um serviço aberto: o que o teste grava e lê direto no banco. */
  function pecas(app: INestApplication): Servico {
    const modelos = app.get<Repository<ModeloEntidade>>(getRepositoryToken(ModeloEntidade));
    const grades = app.get<Repository<GradeEntidade>>(getRepositoryToken(GradeEntidade));
    const eventos = app.get<Repository<Evento>>(getRepositoryToken(Evento));
    return {
      agenda: app.get(AgendaService),
      conferencia: app.get(ConferenciaService),
      eventos: () => eventos.find({ order: { id: 'ASC' } }),
      modelo: async (diaSemana, itens = [jornal('10:00:00')]) => {
        await modelos.save({ diaSemana, itens, gravacoes: [], atualizadoEm: 1 });
      },
      grade: async (data, armada, itens = [jornalDoDia('10:00:00', armada)], trechos) => {
        const armadaEm = armada ? 1 : null;
        await grades.save({ data, armada, armadaEm, itens, gravacoes: [], trechos, atualizadoEm: 1 });
      },
    };
  }

  /** O serviço sem laços (`rodarEm` faz o que um tick faria), no banco em memória ou no arquivo `arquivoDoBanco`. */
  async function subir(
    agora: string,
    opcoes: { config?: Partial<ConfigPlayout>; arquivoDoBanco?: string } = {},
  ): Promise<Servico & { teste: AppDeTeste; rodarEm(quando: Instante): Promise<void> }> {
    const teste = await criarAppDeTeste({
      agora,
      banco: opcoes.arquivoDoBanco,
      config: opcoes.config,
      dependencias: dependencias(),
    });
    abertos.push(teste);
    const servico = pecas(teste.app);
    return {
      teste,
      ...servico,
      // O relógio do serviço anda junto: a conferência marca a hora nele, e não no `agora` que a agenda recebe.
      rodarEm: async (quando) => {
        teste.relogio.agora = quando;
        await servico.agenda.rodar(quando);
      },
    };
  }

  const resumo = (eventos: Evento[]) =>
    eventos.map((e) => ({ data: e.data, tipo: e.tipo, chave: e.chave, texto: e.texto }));
  const textosDosAvisos = (): string[] => avisos.enviar.mock.calls.map(([aviso]) => aviso.texto);
  /** A conferência de cada data com os problemas que o teste manda (as outras datas saem sem problema). */
  const conferenciaCom =
    (agora: Instante, problemasPorData: Record<string, string[]>) =>
    async (data: string): Promise<ResultadoConferencia> => ({
      data,
      em: agora,
      problemas: problemasPorData[data] ?? [],
      observacoes: [],
    });

  /** Espera a condição (uma consulta ao banco, por exemplo) valer, sem passar de 2 s. */
  async function ate(condicao: () => boolean | Promise<boolean>, limiteMs = 2000): Promise<void> {
    const inicio = Date.now();
    while (!(await condicao())) {
      if (Date.now() - inicio > limiteMs) throw new Error('a condição não se cumpriu a tempo');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  /** Uma promessa que o teste resolve quando quiser. */
  function pendente(): { promessa: Promise<void>; liberar(): void } {
    let liberar!: () => void;
    const promessa = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    return { promessa, liberar };
  }

  describe('as tarefas', () => {
    it('a semanal confere cada data e manda um aviso só, com o texto das datas com problema', async () => {
      const agora = em(SEXTA, '18:00:00');
      const servico = await subir(iso(SEXTA, '18:00:00'));
      // Sexta, sábado e domingo têm modelo; a sexta de hoje fica de fora, e a da semana seguinte (hoje + 7) entra.
      await servico.modelo(5);
      await servico.modelo(6);
      await servico.modelo(0);
      const conferir = jest
        .spyOn(servico.conferencia, 'conferir')
        .mockImplementation(
          conferenciaCom(agora, { [SABADO]: ['o arquivo "D:\\jornal.mp4" não existe'], '2026-12-18': ['o vMix não responde'] }),
        );
      await servico.rodarEm(agora);

      // Cada data é conferida sem aviso; quem avisa é a semanal, uma vez.
      expect(conferir.mock.calls).toEqual([
        [SABADO, { avisar: false }],
        [DOMINGO, { avisar: false }],
        ['2026-12-18', { avisar: false }],
      ]);
      expect(avisos.enviar).toHaveBeenCalledTimes(1);
      const [[aviso, data]] = avisos.enviar.mock.calls;
      expect(aviso).toMatchObject({ tipo: 'conferenciaSemanal', chave: `conferencia:semanal:${agora}`, em: agora });
      // As datas com problema, na ordem, separadas por uma linha em branco; a sem problema (domingo) fica de fora.
      expect(aviso.texto).toBe(
        '18h00 — conferência de sábado 12/12: 1 problema\n• o arquivo "D:\\jornal.mp4" não existe\n\n' +
          '18h00 — conferência de sexta 18/12: 1 problema\n• o vMix não responde',
      );
      expect(aviso.texto).not.toContain('domingo');
      expect(data).toBe(dataDe(agora));
      expect(data).toBe(SEXTA);
    });

    it('sem problema em nenhuma data, um aviso conferenciaOk com o texto de todas', async () => {
      const agora = em(SEXTA, '18:00:00');
      const servico = await subir(iso(SEXTA, '18:00:00'));
      await servico.modelo(6);
      await servico.modelo(0);
      jest.spyOn(servico.conferencia, 'conferir').mockImplementation(conferenciaCom(agora, {}));
      await servico.rodarEm(agora);

      expect(avisos.enviar.mock.calls).toEqual([
        [
          {
            chave: `conferencia:semanal:${agora}`,
            tipo: 'conferenciaOk',
            texto: '18h00 — conferência de sábado 12/12: OK\n\n18h00 — conferência de domingo 13/12: OK',
            em: agora,
          },
          SEXTA,
        ],
      ]);
    });

    it('cada data ainda grava o seu evento conferencia', async () => {
      const agora = em(SEXTA, '18:00:00');
      const servico = await subir(iso(SEXTA, '18:00:00'));
      await servico.modelo(5);
      await servico.modelo(6);
      await servico.modelo(0);
      await servico.rodarEm(agora);

      const eventos = await servico.eventos();
      expect(resumo(eventos).map((e) => [e.data, e.tipo])).toEqual([
        [SABADO, 'conferencia'],
        [DOMINGO, 'conferencia'],
        ['2026-12-18', 'conferencia'],
        [SEXTA, 'agenda'],
      ]);
      expect(eventos.at(-1)).toMatchObject({
        data: SEXTA,
        em: agora,
        tipo: 'agenda',
        chave: 'agenda:semanal:2026-12-11',
        texto: 'tarefa agenda:semanal:2026-12-11 feita',
      });
      // Sem grade, cada data sai com problema: o aviso único leva o mesmo resumo que cada evento guardou.
      expect(avisos.enviar).toHaveBeenCalledTimes(1);
      const [[aviso]] = avisos.enviar.mock.calls;
      expect(aviso.tipo).toBe('conferenciaSemanal');
      expect(aviso.texto).toBe(
        eventos
          .filter((e) => e.tipo === 'conferencia')
          .map((e) => e.texto)
          .join('\n\n'),
      );
    });

    it('a semanal sem nenhuma data não manda aviso, e a tarefa fica feita', async () => {
      const servico = await subir(iso(SEXTA, '18:00:00'));
      await servico.rodarEm(em(SEXTA, '18:00:00'));
      expect(avisos.enviar).not.toHaveBeenCalled();
      expect(resumo(await servico.eventos())).toEqual([
        { data: SEXTA, tipo: 'agenda', chave: 'agenda:semanal:2026-12-11', texto: 'tarefa agenda:semanal:2026-12-11 feita' },
      ]);
    });

    it('sem modelo nem grade: nenhuma tarefa', async () => {
      const servico = await subir(iso(SEXTA, '17:00:00'));
      for (const quando of [em(SEXTA, '17:00:00'), em(SABADO, '08:59:00'), em(SABADO, '09:00:00'), em(SABADO, '12:00:00')]) {
        await servico.rodarEm(quando);
      }
      expect(avisos.enviar).not.toHaveBeenCalled();
      expect(await servico.eventos()).toEqual([]);
    });

    it('antes: confere a grade armada 1 h antes do primeiro item', async () => {
      const servico = await subir(iso(SABADO, '08:59:00'));
      await servico.grade(SABADO, true);
      const conferir = jest.spyOn(servico.conferencia, 'conferir');

      await servico.rodarEm(em(SABADO, '08:59:00'));
      expect(conferir).not.toHaveBeenCalled();

      await servico.rodarEm(em(SABADO, '09:00:00'));
      expect(conferir.mock.calls).toEqual([[SABADO, { avisar: true }]]);
      expect(textosDosAvisos()).toEqual([expect.stringMatching(/^09h00 — conferência de sábado 12\/12: /)]);
      expect(resumo(await servico.eventos()).map((e) => [e.data, e.tipo, e.chave])).toEqual([
        [SABADO, 'conferencia', null],
        [SABADO, 'agenda', 'agenda:antes:2026-12-12'],
      ]);
    });

    it('grade não armada 1 h antes: aviso com o horário do primeiro item', async () => {
      const servico = await subir(iso(SABADO, '09:00:00'));
      await servico.modelo(6);
      const conferir = jest.spyOn(servico.conferencia, 'conferir');
      await servico.rodarEm(em(SABADO, '09:00:00'));

      expect(avisos.enviar.mock.calls).toEqual([
        [
          {
            chave: 'agenda:naoArmada:2026-12-12',
            tipo: 'gradeNaoArmada',
            texto: '09h00 — a grade de sábado 12/12 não está armada: às 10h00 (primeiro item) a Rede Minas segue no ar',
            em: em(SABADO, '09:00:00'),
          },
          SABADO,
        ],
      ]);
      expect(conferir).not.toHaveBeenCalled();
      expect(resumo(await servico.eventos())).toEqual([
        {
          data: SABADO,
          tipo: 'agenda',
          chave: 'agenda:naoArmada:2026-12-12',
          texto: 'tarefa agenda:naoArmada:2026-12-12 feita',
        },
      ]);
    });

    it('o primeiro item vem da grade do dia, e não do modelo', async () => {
      const servico = await subir(iso(SABADO, '09:00:00'));
      await servico.modelo(6);
      await servico.modelo(0);
      // O modelo manda às 10:00; as grades (a de sábado em rascunho, a de domingo armada) começam às 11:30.
      await servico.grade(SABADO, false, [jornalDoDia('11:30:00', false)]);
      await servico.grade(DOMINGO, true, [jornalDoDia('11:30:00', true)]);

      await servico.rodarEm(em(SABADO, '09:00:00'));
      expect(avisos.enviar).not.toHaveBeenCalled();

      await servico.rodarEm(em(SABADO, '10:30:00'));
      expect(textosDosAvisos()).toEqual([
        '10h30 — a grade de sábado 12/12 não está armada: às 11h30 (primeiro item) a Rede Minas segue no ar',
      ]);

      await servico.rodarEm(em(DOMINGO, '10:30:00'));
      expect(textosDosAvisos()).toEqual([
        '10h30 — a grade de sábado 12/12 não está armada: às 11h30 (primeiro item) a Rede Minas segue no ar',
        expect.stringMatching(/^10h30 — conferência de domingo 13\/12: /),
      ]);
    });

    it('grade continuada: a conferência de 1 h antes do trecho novo, uma vez, mesmo com a da manhã feita', async () => {
      const servico = await subir(iso(SABADO, '13:00:00'));
      const jornal = jornalDoDia('14:00:00', true);
      await servico.grade(SABADO, true, [jornal]);
      await servico.rodarEm(em(SABADO, '13:00:00'));
      // Continuada às 15h20 com a Tarde às 17h00.
      const tarde: ItemDia = { ...jornalDoDia('17:00:00', true), id: 'tarde', nome: 'Tarde' };
      const trechos = [{ primeiroItemId: 'tarde', abertoEm: em(SABADO, '15:20:00') }];
      await servico.grade(SABADO, true, [jornal, tarde], trechos);
      const conferir = jest.spyOn(servico.conferencia, 'conferir');

      await servico.rodarEm(em(SABADO, '15:59:00'));
      expect(conferir).not.toHaveBeenCalled();
      await servico.rodarEm(em(SABADO, '16:00:00'));
      await servico.rodarEm(em(SABADO, '16:05:00'));
      expect(conferir.mock.calls).toEqual([[SABADO, { avisar: true }]]);
      expect(textosDosAvisos()).toEqual([
        expect.stringMatching(/^13h00 — conferência de sábado 12\/12: /),
        expect.stringMatching(/^16h00 — conferência de sábado 12\/12: /),
      ]);
      expect(resumo(await servico.eventos()).map((e) => [e.tipo, e.chave])).toEqual([
        ['conferencia', null],
        ['agenda', 'agenda:antes:2026-12-12'],
        ['conferencia', null],
        ['agenda', 'agenda:antes:2026-12-12#tarde'],
      ]);
    });

    it('dia sem itens não conta: nem o da grade (que vale mais que o modelo), nem o do modelo', async () => {
      const servico = await subir(iso(SABADO, '09:00:00'));
      await servico.modelo(6);
      await servico.grade(SABADO, false, []);
      await servico.modelo(0, []);
      // Sem horário fixo no primeiro item não há como saber quando o dia começa.
      await servico.modelo(1, [jornal(null)]);

      for (const data of [SABADO, DOMINGO, SEGUNDA]) {
        for (const horario of ['00:00:00', '09:00:00', '10:00:00']) await servico.rodarEm(em(data, horario));
      }
      expect(avisos.enviar).not.toHaveBeenCalled();
      expect(await servico.eventos()).toEqual([]);
    });
  });

  describe('o que já foi feito', () => {
    it('tarefa feita não se repete depois de um reinício dentro da janela', async () => {
      const primeiro = await subir(iso(SEXTA, '18:00:00'), { arquivoDoBanco: banco });
      await primeiro.modelo(6);
      await primeiro.rodarEm(em(SEXTA, '18:00:00'));
      expect(avisos.enviar).toHaveBeenCalledTimes(1);
      const feitos = resumo(await primeiro.eventos());
      expect(feitos.map((e) => e.tipo)).toEqual(['conferencia', 'agenda']);
      abertos.splice(abertos.indexOf(primeiro.teste), 1);
      await primeiro.teste.fechar();

      const segundo = await subir(iso(SEXTA, '18:05:00'), { arquivoDoBanco: banco });
      const conferir = jest.spyOn(segundo.conferencia, 'conferir');
      await segundo.rodarEm(em(SEXTA, '18:05:00'));
      expect(conferir).not.toHaveBeenCalled();
      expect(avisos.enviar).toHaveBeenCalledTimes(1);
      expect(resumo(await segundo.eventos())).toEqual(feitos);
    });

    it('tarefa que já está rodando não roda de novo', async () => {
      const servico = await subir(iso(SEXTA, '18:00:00'));
      await servico.modelo(6);
      const espera = pendente();
      const conferir = jest.spyOn(servico.conferencia, 'conferir').mockImplementation(async (data) => {
        await espera.promessa;
        return { data, em: em(SEXTA, '18:00:00'), problemas: [], observacoes: [] };
      });

      const primeira = servico.rodarEm(em(SEXTA, '18:00:00'));
      await ate(() => conferir.mock.calls.length === 1);
      await servico.rodarEm(em(SEXTA, '18:00:30'));
      expect(conferir).toHaveBeenCalledTimes(1);
      expect(await servico.eventos()).toEqual([]);

      espera.liberar();
      await primeira;
      expect(resumo(await servico.eventos()).map((e) => e.chave)).toEqual(['agenda:semanal:2026-12-11']);
      // Terminada, vale pelo banco.
      await servico.rodarEm(em(SEXTA, '18:01:00'));
      expect(conferir).toHaveBeenCalledTimes(1);
    });
  });

  describe('o que dá errado', () => {
    it('a data cuja conferência lança vai ao log e as outras seguem no aviso', async () => {
      const servico = await subir(iso(SEXTA, '18:00:00'));
      await servico.modelo(6);
      await servico.modelo(0);
      const conferir = jest.spyOn(servico.conferencia, 'conferir');
      conferir.mockRejectedValueOnce(new Error('a conferência travou'));
      await servico.rodarEm(em(SEXTA, '18:00:00'));

      expect(conferir.mock.calls.map(([data]) => data)).toEqual([SABADO, DOMINGO]);
      expect(linhasDoLog).toEqual([`Agenda: a conferência de ${SABADO} falhou (a conferência travou)`]);
      expect(avisos.enviar).toHaveBeenCalledTimes(1);
      expect(textosDosAvisos()).toEqual([expect.stringMatching(/^18h00 — conferência de domingo 13\/12: /)]);
      expect(textosDosAvisos()[0]).not.toContain('sábado');
      expect(resumo(await servico.eventos()).map((e) => [e.tipo, e.chave])).toEqual([
        ['conferencia', null],
        ['agenda', 'agenda:semanal:2026-12-11'],
      ]);
    });

    it('a semanal em que toda conferência lança não manda aviso, e a tarefa fica feita', async () => {
      const servico = await subir(iso(SEXTA, '18:00:00'));
      await servico.modelo(6);
      await servico.modelo(0);
      jest.spyOn(servico.conferencia, 'conferir').mockRejectedValue(new Error('a conferência travou'));
      await servico.rodarEm(em(SEXTA, '18:00:00'));

      expect(avisos.enviar).not.toHaveBeenCalled();
      expect(linhasDoLog).toEqual([
        `Agenda: a conferência de ${SABADO} falhou (a conferência travou)`,
        `Agenda: a conferência de ${DOMINGO} falhou (a conferência travou)`,
      ]);
      expect(resumo(await servico.eventos()).map((e) => e.chave)).toEqual(['agenda:semanal:2026-12-11']);
    });

    it('o aviso da semanal que não sai vai para o log, e a tarefa fica feita', async () => {
      const agora = em(SEXTA, '18:00:00');
      const servico = await subir(iso(SEXTA, '18:00:00'));
      await servico.modelo(6);
      avisos.enviar.mockRejectedValueOnce(new Error('a fila não aceitou'));
      await servico.rodarEm(agora);

      expect(linhasDoLog).toEqual([`Agenda: o aviso conferencia:semanal:${agora} não saiu (a fila não aceitou)`]);
      expect(resumo(await servico.eventos()).map((e) => e.chave)).toEqual([null, 'agenda:semanal:2026-12-11']);
    });

    it('aviso que não sai vai para o log, e a tarefa fica feita', async () => {
      const servico = await subir(iso(SABADO, '09:00:00'));
      await servico.modelo(6);
      avisos.enviar.mockRejectedValueOnce(new Error('a fila não aceitou'));
      await servico.rodarEm(em(SABADO, '09:00:00'));

      expect(linhasDoLog).toEqual(['Agenda: o aviso agenda:naoArmada:2026-12-12 não saiu (a fila não aceitou)']);
      expect(resumo(await servico.eventos()).map((e) => e.chave)).toEqual(['agenda:naoArmada:2026-12-12']);
    });

    it('registro da tarefa que não grava: o aviso sai uma vez só, e o log diz', async () => {
      const servico = await subir(iso(SABADO, '09:00:00'));
      await servico.modelo(6);
      jest.spyOn(servico.teste.app.get(EventosService), 'registrar').mockRejectedValue(new Error('disco cheio'));

      await servico.rodarEm(em(SABADO, '09:00:00'));
      await servico.rodarEm(em(SABADO, '09:00:30'));
      await servico.rodarEm(em(SABADO, '09:09:30'));

      expect(textosDosAvisos()).toEqual([
        '09h00 — a grade de sábado 12/12 não está armada: às 10h00 (primeiro item) a Rede Minas segue no ar',
      ]);
      expect(linhasDoLog).toEqual([
        'Agenda: a tarefa agenda:naoArmada:2026-12-12 foi feita, mas não entrou no registro (disco cheio); ela não se ' +
          'repete enquanto o serviço não reiniciar',
      ]);
    });

    it('registro da tarefa que não grava: a conferência de 1 h antes também não se repete', async () => {
      const servico = await subir(iso(SABADO, '09:00:00'));
      await servico.grade(SABADO, true);
      const conferir = jest.spyOn(servico.conferencia, 'conferir');
      jest.spyOn(servico.teste.app.get(EventosService), 'registrar').mockRejectedValue(new Error('disco cheio'));

      await servico.rodarEm(em(SABADO, '09:00:00'));
      await servico.rodarEm(em(SABADO, '09:00:30'));

      expect(conferir).toHaveBeenCalledTimes(1);
      expect(textosDosAvisos()).toEqual([expect.stringMatching(/^09h00 — conferência de sábado 12\/12: /)]);
    });

    it('uma tarefa que falha não impede as outras do mesmo instante', async () => {
      // A semanal às 23:00 de sexta e a conferência de 1 h antes da grade de sábado, que começa à meia-noite.
      const config = lerConfig({
        vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } },
        conferencia: { semanal: { diaSemana: 5, horario: '23:00' } },
      });
      const servico = await subir(iso(SEXTA, '23:00:00'), { config });
      await servico.grade(SABADO, true, [jornalDoDia('00:00:00', true)]);
      const eventos = servico.teste.app.get(EventosService);
      jest.spyOn(eventos, 'existeChave').mockRejectedValueOnce(new Error('o banco travou'));
      await servico.rodarEm(em(SEXTA, '23:00:00'));

      expect(linhasDoLog).toEqual(['Agenda: a tarefa agenda:semanal:2026-12-11 falhou (o banco travou)']);
      expect(textosDosAvisos()).toEqual([expect.stringMatching(/^23h00 — conferência de sábado 12\/12: /)]);
      expect((await servico.eventos()).map((e) => e.chave)).toEqual([null, 'agenda:antes:2026-12-12']);
    });

    it('nada do que a agenda grava, avisa ou escreve no log repete um segredo da configuração', async () => {
      const [token, chatId, url] = ['123456:TOKEN-SECRETO', '-100987654', 'https://monitor.exemplo/pulso/CHAVE-SECRETA'];
      // A configuração instalada antes da central de avisos, com os campos velhos ainda preenchidos (são ignorados).
      const config = lerConfig({
        vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } },
        telegram: { token, chatId },
        sinalDeVida: { url },
      });
      const servico = await subir(iso(SEXTA, '18:00:00'), { config });
      await servico.modelo(6);
      await servico.modelo(0);
      jest.spyOn(servico.conferencia, 'conferir').mockRejectedValueOnce(new Error('a conferência travou'));
      await servico.rodarEm(em(SEXTA, '18:00:00'));
      avisos.enviar.mockRejectedValueOnce(new Error('a fila não aceitou'));
      await servico.rodarEm(em(SABADO, '09:00:00'));

      expect(linhasDoLog).not.toEqual([]);
      const tudo = JSON.stringify([linhasDoLog, await servico.eventos(), avisos.enviar.mock.calls]);
      for (const segredo of [token, chatId, url]) expect(tudo).not.toContain(segredo);
    });
  });

  describe('os laços', () => {
    /** Os `setInterval` de 30 s que o serviço pede, sem criar temporizador de verdade; os outros seguem normais. */
    function espiarTemporizadores() {
      const pedidos: Array<{ funcao: () => void; unref: jest.Mock }> = [];
      const cancelados: unknown[] = [];
      const intervaloReal = global.setInterval;
      const cancelarReal = global.clearInterval;
      jest.spyOn(global, 'setInterval').mockImplementation(((funcao: () => void, ms?: number, ...resto: unknown[]) => {
        if (ms !== INTERVALO_DA_AGENDA_MS) return (intervaloReal as (...a: unknown[]) => unknown)(funcao, ms, ...resto);
        const unref = jest.fn();
        pedidos.push({ funcao, unref });
        return { unref } as unknown as NodeJS.Timeout;
      }) as unknown as typeof setInterval);
      jest.spyOn(global, 'clearInterval').mockImplementation(((alvo: unknown) => {
        if (pedidos.some((p) => p.unref === (alvo as { unref?: jest.Mock } | undefined)?.unref)) cancelados.push(alvo);
        else cancelarReal(alvo as NodeJS.Timeout);
      }) as typeof clearInterval);
      return { pedidos, cancelados };
    }

    /** O serviço com os laços ligados (o runtime parado), às 09:00 de sábado, no `banco` em arquivo. */
    async function subirComLacos(lacos: boolean): Promise<Servico> {
      const rt = criarRuntimeDeTeste();
      const app = await criarApp({
        config: lerConfig({ vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } } }),
        banco,
        lacos,
        dependencias: {
          ...dependencias(),
          // Como o `criarAppDeTeste`: o log do teste sem a linha da central desligada, que sai em toda partida.
          log: semACentralDesligada(log),
          relogio: () => em(SABADO, '09:00:00'),
          criarRuntime: (fonte, ganchos) => {
            const runtime = rt.criarRuntime(fonte, ganchos);
            jest.spyOn(runtime, 'iniciar').mockImplementation(() => undefined);
            return runtime;
          },
          ligar: () => undefined,
          desligar: () => undefined,
        },
      });
      comLacos.push(app);
      return pecas(app);
    }

    it('sem laços, nenhum temporizador', async () => {
      const { pedidos } = espiarTemporizadores();
      await subirComLacos(false);
      expect(pedidos).toEqual([]);
    });

    it('com laços: confere a cada 30 s com um temporizador unref, sem tick em cima de tick, e um tick que falha não para os outros', async () => {
      const { pedidos } = espiarTemporizadores();
      const servico = await subirComLacos(true);
      await servico.modelo(6);
      expect(INTERVALO_DA_AGENDA_MS).toBe(30_000);
      expect(pedidos).toHaveLength(1);
      expect(pedidos[0].unref).toHaveBeenCalledTimes(1);
      const [{ funcao }] = pedidos;
      const rodar = jest.spyOn(servico.agenda, 'rodar');
      /** Dispara o temporizador até um tick passar (o anterior pode estar acabando) e espera o `rodar` dele terminar. */
      const umTick = async (): Promise<void> => {
        const antes = rodar.mock.calls.length;
        await ate(() => {
          funcao();
          return rodar.mock.calls.length > antes;
        });
        await (rodar.mock.results[antes].value as Promise<void>).catch(() => undefined);
      };

      // O primeiro tick fica preso no aviso; os que chegam enquanto isso não fazem nada.
      const espera = pendente();
      avisos.enviar.mockImplementationOnce(() => espera.promessa);
      funcao();
      await ate(() => avisos.enviar.mock.calls.length === 1);
      funcao();
      funcao();
      expect(rodar).toHaveBeenCalledTimes(1);
      expect(rodar).toHaveBeenCalledWith(em(SABADO, '09:00:00'));

      espera.liberar();
      await ate(async () => (await servico.eventos()).some((e) => e.tipo === 'agenda'));
      expect(textosDosAvisos()).toHaveLength(1);

      // Terminado o primeiro, o seguinte roda (e, com a tarefa feita, não repete o aviso).
      await umTick();
      expect(rodar).toHaveBeenCalledTimes(2);
      expect(textosDosAvisos()).toHaveLength(1);

      // Um tick que falha vai para o log, não derruba nada, e o seguinte roda.
      rodar.mockRejectedValueOnce(new Error('o banco travou'));
      await umTick();
      await ate(() => linhasDoLog.length === 1);
      expect(linhasDoLog).toEqual(['Agenda: a verificação das tarefas falhou (o banco travou)']);
      await umTick();
      expect(rodar).toHaveBeenCalledTimes(4);
    });

    it('ao fechar: para o temporizador e espera o tick que está rodando, antes de o banco fechar', async () => {
      const { pedidos, cancelados } = espiarTemporizadores();
      const servico = await subirComLacos(true);
      await servico.modelo(6);
      const espera = pendente();
      avisos.enviar.mockImplementationOnce(() => espera.promessa);
      pedidos[0].funcao();
      await ate(() => avisos.enviar.mock.calls.length === 1);

      let fechado = false;
      const fechando = comLacos[0].close().then(() => void (fechado = true));
      await ate(() => cancelados.length === 1);
      expect(cancelados[0]).toMatchObject({ unref: pedidos[0].unref });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(fechado).toBe(false);

      espera.liberar();
      await fechando;
      expect(linhasDoLog).toEqual([]);
      // O evento da tarefa chegou ao banco antes de ele fechar.
      const depois = await subir(iso(SABADO, '09:05:00'), { arquivoDoBanco: banco });
      expect((await depois.eventos()).map((e) => e.chave)).toEqual(['agenda:naoArmada:2026-12-12']);
    });
  });
});
