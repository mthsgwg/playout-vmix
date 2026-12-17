import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GcPadrao } from '../adaptadores/ntv-gc';
import { Registrador } from '../adaptadores/registrador';
import { EstadoVmix, InputVmix } from '../adaptadores/vmix/estado-vmix';
import { CentralDeAvisos, EstadoDaCentral } from '../adaptadores/central-de-avisos';
import { CentralFalsa } from '../adaptadores/testes/central-falsa';
import { GradeEntidade } from '../grades/grade.entity';
import { GravacaoModelo, ItemDia } from '../grades/tipos';
import { InfoArquivo, SistemaDeArquivos } from '../midia/arquivos';
import { Episodio, Origem } from '../midia/episodio';
import { LeitorDeMidia } from '../midia/leitor-de-midia';
import { Aviso, PortaAvisos } from '../motor';
import { ConfigPlayout, lerConfig } from '../runtime/config';
import { DependenciasServico } from '../servico/dependencias';
import { EventosService } from '../servico/eventos.service';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { ConferenciaService } from './conferencia.service';
import { conferirCentral, EstadoDaCentralNaTela, estadoNaTela, ResultadoConferencia } from './conferencia';
import { textoDaConferencia } from './textos';

const QUINTA = '2026-12-10T12:00:00-03:00';
const EM = Date.parse(QUINTA);
const SABADO = '2026-12-12';
const MIN = 60_000;
const GB = 1024 ** 3;
const RECENTE = Date.parse('2026-12-10T10:00:00-03:00');
/** Mais de 7 dias antes da meia-noite do sábado. */
const ANTIGO = Date.parse('2026-12-03T10:00:00-03:00');
const PASTA_GRAVACOES = 'D:\\Gravacoes';

const CONFIG: ConfigPlayout = lerConfig({
  vmix: {
    inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' },
    pastaGravacoes: PASTA_GRAVACOES,
  },
  conferencia: { espacoMinimoGb: 50 },
});
const configCom = (extras: {
  pastaGravacoes?: string | null;
  contingencia?: string;
  telaSeguranca?: string;
}): ConfigPlayout => ({
  ...CONFIG,
  vmix: {
    ...CONFIG.vmix,
    inputs: {
      ...CONFIG.vmix.inputs,
      contingencia: extras.contingencia ?? CONFIG.vmix.inputs.contingencia,
      telaSeguranca: extras.telaSeguranca ?? CONFIG.vmix.inputs.telaSeguranca,
    },
    pastaGravacoes: extras.pastaGravacoes === undefined ? CONFIG.vmix.pastaGravacoes : extras.pastaGravacoes,
  },
});

const inputVmix = (number: number, key: string, title: string): InputVmix => ({
  key,
  number,
  title,
  type: 'Video',
  state: 'Running',
  posicaoMs: 0,
  duracaoMs: 0,
  meterF1: 0,
  meterF2: 0,
});

/** O vMix do preset: os três inputs fixos da configuração e o SRT da missa; saída externa ligada. */
const VMIX_OK: EstadoVmix = {
  versao: '29.0.0.0',
  edicao: '4K',
  inputs: [
    inputVmix(2, 'KEY-RM', 'Rede Minas'),
    inputVmix(3, 'KEY-CONT', 'CONTINGENCIA'),
    inputVmix(4, 'KEY-TELA', 'TELA'),
    inputVmix(5, 'KEY-SRT', 'SRT Missa'),
  ],
  ativo: 2,
  externo: true,
  gravando: false,
};

const GCS_OK: GcPadrao[] = [{ id: 'gc1', nome: 'Lower third', ativo: true }];

const episodio = (caminho: string, minutos: number, modificadoEm = RECENTE, tamanho = 1000): Episodio => ({
  caminho,
  modificadoEm,
  tamanho,
  duracaoMs: minutos * MIN,
});
const info = (caminho: string, modificadoEm = RECENTE, tamanho = 1000): InfoArquivo => ({ caminho, modificadoEm, tamanho });

const arquivo = (caminho: string): Origem => ({ tipo: 'arquivo', caminho });
const pasta = (caminho: string): Origem => ({ tipo: 'pasta', caminho });
const inicioEm = (horario: string | null): ItemDia['inicio'] =>
  horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario };

const gcDoInicio = (gcPadraoId: string) => ({
  gcPadraoId,
  referencia: 'inicio' as const,
  deslocamentoMs: 5_000,
  duracaoMs: 8_000,
});

type Extras = Record<string, unknown>;

/** Um gravado armado: o episódio congelado, de onde a origem vem (o arquivo dele, ou outra, como uma pasta). */
const gravadoArmado = (
  id: string,
  nome: string,
  horario: string | null,
  congelado: Episodio,
  origem: Origem = arquivo(congelado.caminho),
  extras: Extras = {},
): ItemDia =>
  ({
    id,
    nome,
    tipo: 'gravado',
    inicio: inicioEm(horario),
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    origem,
    congelado: { tipo: 'gravado', arquivo: congelado },
    ...extras,
  }) as ItemDia;

/** Uma live armada, no input `inputKey` do vMix, com ou sem reserva (o episódio congelado e a origem dele). */
const liveArmada = (
  id: string,
  nome: string,
  horario: string,
  limite: string,
  input: string,
  inputKey: string,
  reserva: { origem: Origem; congelado: Episodio } | null = null,
  extras: Extras = {},
): ItemDia =>
  ({
    id,
    nome,
    tipo: 'live',
    inicio: inicioEm(horario),
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    input,
    limite,
    reserva: reserva?.origem ?? null,
    congelado: { tipo: 'live', inputKey, reserva: reserva?.congelado ?? null },
    ...extras,
  }) as ItemDia;

/** Itens do rascunho: o mesmo que `gravadoArmado` e `liveArmada`, sem nada congelado. */
const gravadoRascunho = (id: string, nome: string, horario: string | null, origem: Origem, extras: Extras = {}): ItemDia =>
  ({
    id,
    nome,
    tipo: 'gravado',
    inicio: inicioEm(horario),
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    origem,
    congelado: null,
    ...extras,
  }) as ItemDia;

const liveRascunho = (
  id: string,
  nome: string,
  horario: string,
  limite: string,
  input: string,
  reserva: Origem | null = null,
): ItemDia =>
  ({
    id,
    nome,
    tipo: 'live',
    inicio: inicioEm(horario),
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    input,
    limite,
    reserva,
    congelado: null,
  }) as ItemDia;

/** O item Rede Minas: sem arquivo, input nem reserva; armado, o congelado dele é só o tipo. */
const redeMinas = (id: string, horario: string | null, congelado: ItemDia['congelado'] = { tipo: 'rede' }): ItemDia =>
  ({
    id,
    nome: 'Rede Minas',
    tipo: 'rede',
    inicio: inicioEm(horario),
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    congelado,
  }) as ItemDia;

/** A grade em que tudo está certo: o Jornal (gravado, com GC, que grava) e a Missa (live com reserva), armados. */
const JORNAL = episodio('D:\\jornal.mp4', 30);
const RESERVA = episodio('D:\\reserva.mp4', 20);
const gradeOk = (): ItemDia[] => [
  gravadoArmado('jornal', 'Jornal', '09:00:00', JORNAL, undefined, { gravar: true, gcs: [gcDoInicio('gc1')] }),
  liveArmada('missa', 'Missa', '10:00:00', '11:00:00', 'SRT Missa', 'KEY-SRT', {
    origem: arquivo(RESERVA.caminho),
    congelado: RESERVA,
  }),
];

describe('conferência da grade', () => {
  // O mundo de fora, falso: o teste muda o que precisa antes de conferir.
  let infos: Map<string, InfoArquivo | Error>;
  let pastas: Map<string, InfoArquivo[]>;
  let duracoes: Map<string, number | Error>;
  let espacoLivre: number | Error;
  const arquivos = {
    info: jest.fn(async (caminho: string) => {
      const achado = infos.get(caminho);
      if (achado === undefined) throw new Error(`o arquivo "${caminho}" não existe`);
      if (achado instanceof Error) throw achado;
      return achado;
    }),
    listar: jest.fn(async (caminho: string) => {
      const lista = pastas.get(caminho);
      if (lista === undefined) throw new Error(`a pasta "${caminho}" não existe`);
      return lista;
    }),
    espacoLivre: jest.fn(async () => {
      if (espacoLivre instanceof Error) throw espacoLivre;
      return espacoLivre;
    }),
  } satisfies SistemaDeArquivos;
  const midia = {
    duracaoMs: jest.fn(async (caminho: string) => {
      const lida = duracoes.get(caminho) ?? 30 * MIN;
      if (lida instanceof Error) throw lida;
      return lida;
    }),
  } satisfies LeitorDeMidia;
  const vmixEstado = jest.fn<Promise<EstadoVmix>, []>();
  const gcs = { listar: jest.fn<Promise<GcPadrao[]>, []>() };
  /** A central de avisos de mentira; cada teste começa com ela ligada e respondendo. */
  let central: CentralFalsa;
  const avisos = { enviar: jest.fn<Promise<void>, [Aviso, string]>() } satisfies PortaAvisos;

  const abertos: AppDeTeste[] = [];
  const linhasDoLog: string[] = [];
  const log: Registrador = { info: (m) => linhasDoLog.push(m), erro: (m) => linhasDoLog.push(m) };

  beforeEach(() => {
    jest.clearAllMocks();
    linhasDoLog.length = 0;
    infos = new Map();
    pastas = new Map();
    duracoes = new Map();
    espacoLivre = 200 * GB;
    vmixEstado.mockResolvedValue(VMIX_OK);
    gcs.listar.mockResolvedValue(GCS_OK);
    central = new CentralFalsa();
    central.ligada = true;
    central.situacao = { situacao: 'respondendo' };
    avisos.enviar.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    for (const aberto of abertos.splice(0)) await aberto.fechar();
  });

  interface Servico {
    teste: AppDeTeste;
    conferencia: ConferenciaService;
    grades: Repository<GradeEntidade>;
    eventos: EventosService;
    /** Grava a grade armada do sábado e põe no disco falso os arquivos como foram congelados. */
    armar(itens: ItemDia[], gravacoes?: GravacaoModelo[]): Promise<void>;
    /** Grava o rascunho do sábado (nada congelado). */
    rascunho(itens: ItemDia[], gravacoes?: GravacaoModelo[]): Promise<void>;
    /** `POST /api/conferencia`. */
    pedir(corpo: unknown): ReturnType<AppDeTeste['http']['post']>;
  }

  async function subir(
    extras: { config?: ConfigPlayout; central?: DependenciasServico['central']; avisos?: PortaAvisos } = {},
  ): Promise<Servico> {
    const teste = await criarAppDeTeste({
      agora: QUINTA,
      config: extras.config ?? CONFIG,
      dependencias: {
        log,
        arquivos,
        midia,
        vmixEstado,
        gcs,
        central: extras.central ?? central,
        avisos: extras.avisos ?? avisos,
      },
    });
    abertos.push(teste);
    const grades = teste.app.get<Repository<GradeEntidade>>(getRepositoryToken(GradeEntidade));
    const gravar = async (armada: boolean, itens: ItemDia[], gravacoes: GravacaoModelo[]): Promise<void> => {
      await grades.save({ data: SABADO, armada, armadaEm: armada ? 1 : null, itens, gravacoes, atualizadoEm: 1 });
    };
    return {
      teste,
      conferencia: teste.app.get(ConferenciaService),
      grades,
      eventos: teste.app.get(EventosService),
      armar: async (itens, gravacoes = []) => {
        for (const item of itens) {
          const { congelado } = item;
          if (congelado?.tipo === 'gravado') infos.set(congelado.arquivo.caminho, info(congelado.arquivo.caminho, congelado.arquivo.modificadoEm, congelado.arquivo.tamanho));
          if (congelado?.tipo === 'live' && congelado.reserva !== null) {
            const { caminho, modificadoEm, tamanho } = congelado.reserva;
            infos.set(caminho, info(caminho, modificadoEm, tamanho));
          }
        }
        await gravar(true, itens, gravacoes);
      },
      rascunho: (itens, gravacoes = []) => gravar(false, itens, gravacoes),
      pedir: (corpo) => teste.http.post('/api/conferencia').send(corpo as object),
    };
  }

  /** A conferência do sábado, direto no serviço (o que a agenda chama). */
  const conferir = (servico: Servico, avisar = false): Promise<ResultadoConferencia> =>
    servico.conferencia.conferir(SABADO, { avisar });

  async function ate(condicao: () => boolean, limiteMs = 2000): Promise<void> {
    const inicio = Date.now();
    while (!condicao()) {
      if (Date.now() - inicio > limiteMs) throw new Error('a condição não se cumpriu a tempo');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  describe('o resultado', () => {
    it('tudo certo: OK sem observações', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());

      const resultado = await conferir(servico);

      expect(resultado).toEqual({ data: SABADO, em: EM, problemas: [], observacoes: [] });
      expect(textoDaConferencia(resultado)).toBe('12h00 — conferência de sábado 12/12: OK');
    });

    it('a grade com a Rede Minas no meio: nada a conferir por causa dela (armada)', async () => {
      const servico = await subir();
      await servico.armar([
        gravadoArmado('a', 'A', '08:00:00', episodio('D:\\a.mp4', 30)),
        redeMinas('r', '09:00:00'),
        gravadoArmado('b', 'B', '14:00:00', episodio('D:\\b.mp4', 30)),
      ]);

      const resultado = await conferir(servico);

      expect(resultado).toEqual({ data: SABADO, em: EM, problemas: [], observacoes: [] });
      // O ffprobe só abriu os dois gravados.
      expect(midia.duracaoMs.mock.calls.map(([caminho]) => caminho)).toEqual(['D:\\a.mp4', 'D:\\b.mp4']);
    });

    it('1 problema no singular', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      vmixEstado.mockResolvedValue({ ...VMIX_OK, externo: false });

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['a saída externa (SDI) do vMix está desligada']);
      expect(textoDaConferencia(resultado)).toBe(
        '12h00 — conferência de sábado 12/12: 1 problema\n• a saída externa (SDI) do vMix está desligada',
      );
    });

    it('vMix fora: um problema, e NTV-GC e a central de avisos ainda são conferidos', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      vmixEstado.mockRejectedValue(new Error('vMix estado: ECONNREFUSED'));
      gcs.listar.mockResolvedValue([]);
      central.situacao = { situacao: 'chaveRecusada' };

      const resultado = await conferir(servico);

      // O vMix só dá um problema (os inputs fixos, o input da live e a saída externa ficam sem conferir), e as conferências
      // seguintes rodam: o GC `gc1` do Jornal não está na lista, e a central recusou a chave.
      expect(resultado.problemas).toEqual([
        'vMix não responde (vMix estado: ECONNREFUSED)',
        'GC gc1 (de "Jornal") não existe no NTV-GC',
        'Central de avisos recusou a chave (AVISOS_CHAVE)',
      ]);
      expect(gcs.listar).toHaveBeenCalledTimes(1);
    });

    it('as conferências saem na ordem do brief: grade, arquivos, conflitos, vMix, NTV-GC, disco, central de avisos', async () => {
      central.situacao = { situacao: 'desligada' };
      const servico = await subir();
      const jornal = gravadoArmado('jornal', 'Jornal', '09:00:00', episodio('D:\\jornal.mp4', 90, ANTIGO), undefined, {
        gravar: true,
        gcs: [gcDoInicio('gc9')],
      });
      await servico.armar([jornal, gradeOk()[1]]);
      infos.set('D:\\reserva.mp4', new Error('sumiu'));
      vmixEstado.mockResolvedValue({ ...VMIX_OK, externo: false });
      espacoLivre = 1 * GB;

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([
        '"Missa": o arquivo D:\\reserva.mp4 não existe mais',
        '"Jornal" passa das 10h00 em 30 min',
        'a saída externa (SDI) do vMix está desligada',
        'GC gc9 (de "Jornal") não existe no NTV-GC',
        `pouco espaço para gravar em ${PASTA_GRAVACOES}: 1,0 GB livres (mínimo 50,0 GB)`,
      ]);
      expect(resultado.observacoes).toEqual([
        '"Jornal": o episódio jornal.mp4 é de 03/12 e pode ser repetido',
        'Central de avisos desligada: os avisos só vão para o log',
      ]);
    });

    it('grade de outra data: o resultado leva a data pedida e o relógio do serviço', async () => {
      const servico = await subir();
      servico.teste.relogio.agora = Date.parse('2026-12-11T18:00:00-03:00');

      const resultado = await servico.conferencia.conferir('2026-12-13', { avisar: false });

      expect(resultado).toEqual({
        data: '2026-12-13',
        em: Date.parse('2026-12-11T18:00:00-03:00'),
        problemas: ['não há grade de domingo 13/12'],
        observacoes: [],
      });
    });
  });

  describe('1. grade', () => {
    it('sem grade: o problema "não há grade", e a conferência para por aqui', async () => {
      central.situacao = { situacao: 'desligada' };
      const servico = await subir();

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['não há grade de sábado 12/12']);
      // A central desligada daria uma observação: o passo 7 não rodou.
      expect(resultado.observacoes).toEqual([]);
      expect(vmixEstado).not.toHaveBeenCalled();
      expect(gcs.listar).not.toHaveBeenCalled();
      expect(arquivos.espacoLivre).not.toHaveBeenCalled();
    });

    it('grade que não está armada: o problema, e as outras conferências seguem', async () => {
      const servico = await subir();
      infos.set('D:\\jornal.mp4', info('D:\\jornal.mp4'));
      await servico.rascunho([gravadoRascunho('jornal', 'Jornal', '09:00:00', arquivo('D:\\jornal.mp4'))]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['a grade não está armada']);
      expect(vmixEstado).toHaveBeenCalledTimes(1);
      expect(gcs.listar).toHaveBeenCalledTimes(1);
    });

    it('grade que não está armada, com a central desligada: a observação dela também sai', async () => {
      central.situacao = { situacao: 'desligada' };
      const servico = await subir();
      infos.set('D:\\jornal.mp4', info('D:\\jornal.mp4'));
      await servico.rascunho([gravadoRascunho('jornal', 'Jornal', '09:00:00', arquivo('D:\\jornal.mp4'))]);

      const resultado = await conferir(servico);

      expect(resultado.observacoes).toEqual(['Central de avisos desligada: os avisos só vão para o log']);
    });
  });

  describe('2. arquivos da grade armada', () => {
    it('arquivo que sumiu: "não existe mais", sem ler a duração', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      infos.set('D:\\jornal.mp4', new Error('o arquivo "D:\\jornal.mp4" não existe'));

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['"Jornal": o arquivo D:\\jornal.mp4 não existe mais']);
      expect(midia.duracaoMs).not.toHaveBeenCalledWith('D:\\jornal.mp4');
    });

    it.each([
      ['o tamanho', info('D:\\jornal.mp4', RECENTE, 2000)],
      ['a data de modificação', info('D:\\jornal.mp4', RECENTE + 1000, 1000)],
    ])('arquivo que mudou depois de armar: muda %s', async (_o, noDisco) => {
      const servico = await subir();
      await servico.armar(gradeOk());
      infos.set('D:\\jornal.mp4', noDisco);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['"Jornal": o arquivo D:\\jornal.mp4 mudou depois de armar']);
    });

    it('o ffprobe que não abre o arquivo: o motivo dele, com o nome do item', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      duracoes.set('D:\\jornal.mp4', new Error('o arquivo "D:\\jornal.mp4" não abriu: Invalid data'));

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['"Jornal": o arquivo "D:\\jornal.mp4" não abriu: Invalid data']);
    });

    it('a reserva da live é conferida como o arquivo do gravado', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      infos.set('D:\\reserva.mp4', info('D:\\reserva.mp4', RECENTE, 5));

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['"Missa": o arquivo D:\\reserva.mp4 mudou depois de armar']);
      expect(midia.duracaoMs.mock.calls.map(([caminho]) => caminho)).toEqual(['D:\\jornal.mp4', 'D:\\reserva.mp4']);
    });

    it('episódio mais novo na pasta: observação, e a grade segue com o congelado', async () => {
      const servico = await subir();
      const ep1 = episodio('D:\\Jornal\\ep-1.mp4', 30);
      await servico.armar([gravadoArmado('jornal', 'Jornal', '09:00:00', ep1, pasta('D:\\Jornal'))]);
      pastas.set('D:\\Jornal', [
        info('D:\\Jornal\\ep-1.mp4', RECENTE, 1000),
        info('D:\\Jornal\\ep-2.mp4', Date.parse('2026-12-11T20:30:00-03:00'), 3000),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([]);
      expect(resultado.observacoes).toEqual([
        '"Jornal": há um episódio mais novo na pasta (ep-2.mp4, de 11/12 20h30); a grade usa ep-1.mp4',
      ]);
    });

    it('pasta em que o congelado ainda é o mais novo, ou onde o outro vídeo tem a mesma data: sem observação', async () => {
      const servico = await subir();
      await servico.armar([
        gravadoArmado('jornal', 'Jornal', '09:00:00', episodio('D:\\Jornal\\ep-1.mp4', 30), pasta('D:\\Jornal')),
      ]);
      // O ep-2 tem o nome maior e a mesma data: a pasta o escolhe, mas ele não é mais novo.
      pastas.set('D:\\Jornal', [info('D:\\Jornal\\ep-1.mp4', RECENTE), info('D:\\Jornal\\ep-2.mp4', RECENTE)]);

      expect((await conferir(servico)).observacoes).toEqual([]);

      pastas.set('D:\\Jornal', [info('D:\\Jornal\\ep-1.mp4', RECENTE), info('D:\\Jornal\\ep-0.mp4', ANTIGO)]);

      expect((await conferir(servico)).observacoes).toEqual([]);
    });

    it('arquivo do trecho encerrado que sumiu da pasta não é problema', async () => {
      const servico = await subir();
      const ep1 = episodio('D:\\Jornal\\ep-1.mp4', 30);
      await servico.armar([
        gravadoArmado('jornal', 'Jornal', '09:00:00', ep1, pasta('D:\\Jornal')),
        gravadoArmado('tarde', 'Tarde', '16:00:00', episodio('D:\\tarde.mp4', 30)),
      ]);
      // O Jornal foi ao ar de manhã, e a grade foi continuada às 15h20 com a Tarde.
      await servico.grades.update(
        { data: SABADO },
        { trechos: [{ primeiroItemId: 'tarde', abertoEm: Date.parse('2026-12-12T15:20:00-03:00') }] },
      );
      // O episódio dele saiu da pasta, e outro chegou.
      infos.delete(ep1.caminho);
      pastas.set('D:\\Jornal', [info('D:\\Jornal\\ep-2.mp4', Date.parse('2026-12-12T10:00:00-03:00'))]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([]);
      expect(resultado.observacoes).toEqual([]);
      expect(midia.duracaoMs.mock.calls.map(([caminho]) => caminho)).toEqual(['D:\\tarde.mp4']);
    });

    it('pasta que não dá mais para olhar não é problema: a grade usa o congelado', async () => {
      const servico = await subir();
      await servico.armar([
        gravadoArmado('jornal', 'Jornal', '09:00:00', episodio('D:\\Jornal\\ep-1.mp4', 30), pasta('D:\\Jornal')),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([]);
      expect(resultado.observacoes).toEqual([]);
    });

    it('vídeo da pasta que não dá para ler: observação com o motivo, não problema, e a grade segue com o congelado', async () => {
      const servico = await subir();
      await servico.armar([
        gravadoArmado('jornal', 'Jornal', '09:00:00', episodio('D:\\Jornal\\ep-1.mp4', 30), pasta('D:\\Jornal')),
      ]);
      // O disco de verdade rejeita assim (`ArquivosDoDisco.listar`) quando um vídeo da pasta não pode ser lido.
      arquivos.listar.mockRejectedValueOnce(new Error('não deu para ler o vídeo "D:\\Jornal\\ep-2.mp4" (EBUSY)'));

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([]);
      expect(resultado.observacoes).toEqual([
        '"Jornal": não deu para ver se há episódio mais novo (não deu para ler o vídeo "D:\\Jornal\\ep-2.mp4" (EBUSY))',
      ]);
      expect(arquivos.listar).toHaveBeenCalledTimes(1);
    });

    it('a reserva que vem de uma pasta também avisa do episódio mais novo', async () => {
      const servico = await subir();
      await servico.armar([
        liveArmada('missa', 'Missa', '10:00:00', '11:00:00', 'SRT Missa', 'KEY-SRT', {
          origem: pasta('D:\\Reprise'),
          congelado: episodio('D:\\Reprise\\r-1.mp4', 20),
        }),
      ]);
      pastas.set('D:\\Reprise', [info('D:\\Reprise\\r-1.mp4', RECENTE), info('D:\\Reprise\\r-2.mp4', RECENTE + 3_600_000)]);

      const resultado = await conferir(servico);

      expect(resultado.observacoes).toEqual([
        '"Missa": há um episódio mais novo na pasta (r-2.mp4, de 10/12 11h00); a grade usa r-1.mp4',
      ]);
    });

    it('episódio com mais de 7 dias na data da grade: observação com o dia dele', async () => {
      const servico = await subir();
      await servico.armar([gravadoArmado('jornal', 'Jornal', '09:00:00', episodio('D:\\jornal.mp4', 30, ANTIGO))]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([]);
      expect(resultado.observacoes).toEqual(['"Jornal": o episódio jornal.mp4 é de 03/12 e pode ser repetido']);
    });
  });

  describe('2. arquivos do rascunho', () => {
    it('resolve como a prévia (a pasta, o mais novo) e lê a duração só do que ela achou', async () => {
      const servico = await subir();
      pastas.set('D:\\Jornal', [info('D:\\Jornal\\ep-1.mp4', ANTIGO), info('D:\\Jornal\\ep-2.mp4', RECENTE)]);
      infos.set('D:\\reserva.mp4', info('D:\\reserva.mp4'));
      await servico.rascunho([
        gravadoRascunho('jornal', 'Jornal', '09:00:00', pasta('D:\\Jornal')),
        liveRascunho('missa', 'Missa', '10:00:00', '11:00:00', 'SRT Missa', arquivo('D:\\reserva.mp4')),
        liveRascunho('culto', 'Culto', '12:00:00', '13:00:00', 'SRT Missa'),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['a grade não está armada']);
      expect(resultado.observacoes).toEqual([]);
      expect(midia.duracaoMs.mock.calls.map(([caminho]) => caminho)).toEqual(['D:\\Jornal\\ep-2.mp4', 'D:\\reserva.mp4']);
    });

    it('a grade com a Rede Minas no meio: sem arquivo para ela, e os conflitos do rascunho são conferidos', async () => {
      const servico = await subir();
      infos.set('D:\\a.mp4', info('D:\\a.mp4'));
      infos.set('D:\\b.mp4', info('D:\\b.mp4'));
      duracoes.set('D:\\a.mp4', 90 * MIN);
      await servico.rascunho([
        gravadoRascunho('a', 'A', '08:00:00', arquivo('D:\\a.mp4')),
        redeMinas('r', '09:00:00', null),
        gravadoRascunho('b', 'B', '14:00:00', arquivo('D:\\b.mp4')),
      ]);

      const resultado = await conferir(servico);

      // O A (1h30) passa das 09h00, quando a Rede Minas entra: o conflito é do A, e a Rede Minas não pede arquivo.
      expect(resultado.problemas).toEqual(['a grade não está armada', '"A" passa das 09h00 em 30 min']);
      expect(resultado.observacoes).toEqual([]);
      expect(midia.duracaoMs.mock.calls.map(([caminho]) => caminho)).toEqual(['D:\\a.mp4', 'D:\\b.mp4']);
    });

    it('arquivo, pasta ou reserva que a prévia não acha: o motivo dela, sem ler a duração', async () => {
      const servico = await subir();
      pastas.set('D:\\Jornal', []);
      await servico.rascunho([
        gravadoRascunho('jornal', 'Jornal', '09:00:00', pasta('D:\\Jornal')),
        gravadoRascunho('doc', 'Documentário', null, arquivo('D:\\doc.mp4')),
        liveRascunho('missa', 'Missa', '10:00:00', '11:00:00', 'SRT Missa', arquivo('D:\\reserva.mp4')),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([
        'a grade não está armada',
        '"Jornal": a pasta "D:\\Jornal" não tem nenhum vídeo',
        '"Documentário": o arquivo "D:\\doc.mp4" não existe',
        '"Missa": o arquivo "D:\\reserva.mp4" não existe',
      ]);
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it('o ffprobe que falha é um problema, e sem alguma duração os conflitos não são conferidos', async () => {
      const servico = await subir();
      infos.set('D:\\jornal.mp4', info('D:\\jornal.mp4'));
      infos.set('D:\\doc.mp4', info('D:\\doc.mp4'));
      duracoes.set('D:\\jornal.mp4', new Error('o arquivo "D:\\jornal.mp4" não abriu: Invalid data'));
      // O documentário tem 3 h e passaria das 10h, mas sem a duração do Jornal nada se confere.
      duracoes.set('D:\\doc.mp4', 180 * MIN);
      await servico.rascunho([
        gravadoRascunho('jornal', 'Jornal', '09:00:00', arquivo('D:\\jornal.mp4')),
        gravadoRascunho('doc', 'Documentário', '09:30:00', arquivo('D:\\doc.mp4')),
        gravadoRascunho('fim', 'Fim', '10:00:00', arquivo('D:\\doc.mp4')),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([
        'a grade não está armada',
        '"Jornal": o arquivo "D:\\jornal.mp4" não abriu: Invalid data',
      ]);
      expect(resultado.observacoes).toEqual(['conflitos de horário não conferidos: falta a duração de algum arquivo']);
    });

    it('com todas as durações, os conflitos do rascunho usam as lidas pelo ffprobe', async () => {
      const servico = await subir();
      infos.set('D:\\jornal.mp4', info('D:\\jornal.mp4'));
      infos.set('D:\\fim.mp4', info('D:\\fim.mp4'));
      duracoes.set('D:\\jornal.mp4', 90 * MIN);
      await servico.rascunho([
        gravadoRascunho('jornal', 'Jornal', '09:00:00', arquivo('D:\\jornal.mp4')),
        gravadoRascunho('fim', 'Fim', '10:00:00', arquivo('D:\\fim.mp4')),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['a grade não está armada', '"Jornal" passa das 10h00 em 30 min']);
      expect(resultado.observacoes).toEqual([]);
    });

    it('episódio com mais de 7 dias: observação, como na armada', async () => {
      const servico = await subir();
      infos.set('D:\\jornal.mp4', info('D:\\jornal.mp4', ANTIGO));
      await servico.rascunho([gravadoRascunho('jornal', 'Jornal', '09:00:00', arquivo('D:\\jornal.mp4'))]);

      const resultado = await conferir(servico);

      expect(resultado.observacoes).toEqual(['"Jornal": o episódio jornal.mp4 é de 03/12 e pode ser repetido']);
    });

    it('rascunho sem itens: nada a conferir nos arquivos nem nos conflitos', async () => {
      const servico = await subir();
      await servico.rascunho([]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['a grade não está armada']);
      expect(resultado.observacoes).toEqual([]);
    });
  });

  describe('3. conflitos da grade armada', () => {
    it('cada conflito é um problema, com o texto do motor', async () => {
      const servico = await subir();
      const jornal = gravadoArmado('jornal', 'Jornal', '09:00:00', episodio('D:\\jornal.mp4', 90));
      await servico.armar(
        [jornal, liveArmada('missa', 'Missa', '10:00:00', '11:00:00', 'SRT Missa', 'KEY-SRT')],
        [{ horario: '12:55:00', comando: 'iniciar' }],
      );

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['"Jornal" passa das 10h00 em 30 min', 'gravação das 12h55: iniciada e nunca parada']);
    });

    it('live com o limite depois do próximo fixo', async () => {
      const servico = await subir();
      await servico.armar([
        liveArmada('missa', 'Missa', '10:00:00', '11:30:00', 'SRT Missa', 'KEY-SRT'),
        gravadoArmado('jornal', 'Jornal', '11:00:00', JORNAL),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['live "Missa": o limite 11h30 passa do próximo fixo (11h00)']);
    });
  });

  describe('4. vMix', () => {
    it('input fixo que não acha, e input fixo que repete outro papel: um problema por papel', async () => {
      const servico = await subir({ config: configCom({ contingencia: 'Contingência de Verão' }) });
      await servico.armar(gradeOk());

      expect((await conferir(servico)).problemas).toEqual([
        'input fixo contingencia: não achei o input "Contingência de Verão" no vMix',
      ]);

      const outro = await subir({ config: configCom({ contingencia: '2' }) });
      await outro.armar(gradeOk());

      expect((await conferir(outro)).problemas).toEqual(['input fixo contingencia: aponta para o mesmo input de redeMinas']);
    });

    it('input fixo com título "PO·" não serve', async () => {
      const servico = await subir({ config: configCom({ telaSeguranca: '4' }) });
      await servico.armar(gradeOk());
      vmixEstado.mockResolvedValue({
        ...VMIX_OK,
        inputs: [...VMIX_OK.inputs.slice(0, 2), inputVmix(4, 'KEY-TELA', 'PO·TELA·0123abcd'), VMIX_OK.inputs[3]],
      });

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([expect.stringMatching(/^input fixo telaSeguranca: .*começando por "PO·"/)]);
    });

    it('live armada cuja key não existe mais no vMix: a key vai no problema', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      vmixEstado.mockResolvedValue({ ...VMIX_OK, inputs: VMIX_OK.inputs.slice(0, 3) });

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['live "Missa": o input KEY-SRT não existe no vMix']);
    });

    it('live do rascunho: a referência é procurada no vMix (número, key ou título)', async () => {
      const servico = await subir();
      await servico.rascunho([
        liveRascunho('a', 'Missa', '10:00:00', '11:00:00', 'srt  missa'),
        liveRascunho('b', 'Culto', '12:00:00', '13:00:00', '5'),
        liveRascunho('c', 'Terço', '14:00:00', '15:00:00', 'SRT Terço'),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['a grade não está armada', 'live "Terço": o input SRT Terço não existe no vMix']);
    });

    it('saída externa (SDI) desligada: problema', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      vmixEstado.mockResolvedValue({ ...VMIX_OK, externo: false });

      expect((await conferir(servico)).problemas).toEqual(['a saída externa (SDI) do vMix está desligada']);
    });
  });

  describe('5. NTV-GC', () => {
    it('listar roda sempre, mesmo sem GC na grade; se falha, é um problema', async () => {
      const servico = await subir();
      await servico.armar([gravadoArmado('jornal', 'Jornal', '09:00:00', JORNAL)]);
      gcs.listar.mockRejectedValue(new Error('NTV-GC listar: HTTP 500'));

      const resultado = await conferir(servico);

      expect(gcs.listar).toHaveBeenCalledTimes(1);
      expect(resultado.problemas).toEqual(['NTV-GC não responde (NTV-GC listar: HTTP 500)']);
    });

    it('GC da grade que não existe, e GC inativo (pelo nome, ou pelo id se não tem nome)', async () => {
      const servico = await subir();
      gcs.listar.mockResolvedValue([
        { id: 'gc1', nome: 'Lower third', ativo: false },
        { id: 'gc2', nome: null, ativo: false },
        { id: 'gc3', nome: 'Bug', ativo: true },
      ]);
      await servico.armar([
        gravadoArmado('jornal', 'Jornal', '09:00:00', JORNAL, undefined, {
          gcs: [gcDoInicio('gc1'), gcDoInicio('gc9'), gcDoInicio('gc3')],
        }),
        gravadoArmado('doc', 'Documentário', '10:00:00', episodio('D:\\doc.mp4', 30), undefined, {
          gcs: [gcDoInicio('gc2')],
        }),
      ]);

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([
        'GC "Lower third" está desativado no NTV-GC',
        'GC gc9 (de "Jornal") não existe no NTV-GC',
        'GC "gc2" está desativado no NTV-GC',
      ]);
    });

    it('o mesmo GC em várias ações e itens dá um problema só', async () => {
      const servico = await subir();
      gcs.listar.mockResolvedValue([]);
      await servico.armar([
        gravadoArmado('jornal', 'Jornal', '09:00:00', JORNAL, undefined, {
          gcs: [gcDoInicio('gc9'), { ...gcDoInicio('gc9'), referencia: 'fim' }],
        }),
        gravadoArmado('doc', 'Documentário', '10:00:00', episodio('D:\\doc.mp4', 30), undefined, {
          gcs: [gcDoInicio('gc9')],
        }),
      ]);

      expect((await conferir(servico)).problemas).toEqual(['GC gc9 (de "Jornal") não existe no NTV-GC']);
    });
  });

  describe('6. disco', () => {
    it('sem item que grave nem `iniciar`: o espaço nem é lido', async () => {
      const servico = await subir();
      await servico.armar([gravadoArmado('jornal', 'Jornal', '09:00:00', JORNAL)]);

      const resultado = await conferir(servico);

      expect(resultado).toMatchObject({ problemas: [], observacoes: [] });
      expect(arquivos.espacoLivre).not.toHaveBeenCalled();
    });

    it('uma gravação `iniciar` na grade basta para conferir o espaço', async () => {
      const servico = await subir();
      espacoLivre = 10 * GB;
      await servico.armar(
        [gravadoArmado('jornal', 'Jornal', '09:00:00', JORNAL)],
        [
          { horario: '09:00:00', comando: 'iniciar' },
          { horario: '09:30:00', comando: 'parar' },
        ],
      );

      const resultado = await conferir(servico);

      expect(arquivos.espacoLivre).toHaveBeenCalledWith(PASTA_GRAVACOES);
      expect(resultado.problemas).toEqual([`pouco espaço para gravar em ${PASTA_GRAVACOES}: 10,0 GB livres (mínimo 50,0 GB)`]);
    });

    it('espaço abaixo do mínimo: os GB com uma casa e vírgula', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      espacoLivre = 12.34 * GB;

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([`pouco espaço para gravar em ${PASTA_GRAVACOES}: 12,3 GB livres (mínimo 50,0 GB)`]);
    });

    it('espaço no mínimo ou acima: nada', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      espacoLivre = 50 * GB;

      expect(await conferir(servico)).toMatchObject({ problemas: [], observacoes: [] });
    });

    it('pasta de gravação não configurada: observação, e o espaço não é lido', async () => {
      const servico = await subir({ config: configCom({ pastaGravacoes: null }) });
      await servico.armar(gradeOk());

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([]);
      expect(resultado.observacoes).toEqual(['pasta de gravação não configurada (vmix.pastaGravacoes): espaço não conferido']);
      expect(arquivos.espacoLivre).not.toHaveBeenCalled();
    });
  });

  describe('7. central de avisos', () => {
    const DESDE = Date.parse('2026-12-10T10:47:00-03:00');
    const linhas: Array<[string, EstadoDaCentral, EstadoDaCentralNaTela, { problemas: string[]; observacoes: string[] }]> = [
      [
        'desligada',
        { situacao: 'desligada' },
        { ok: null, texto: 'desligada', motivo: 'sem AVISOS_URL ou AVISOS_CHAVE no serviço: rode deploy\\avisos.bat' },
        { problemas: [], observacoes: ['Central de avisos desligada: os avisos só vão para o log'] },
      ],
      [
        'aguardando',
        { situacao: 'aguardando' },
        { ok: null, texto: 'aguardando', motivo: 'nenhum pedido à central ainda' },
        { problemas: [], observacoes: [] },
      ],
      ['respondendo', { situacao: 'respondendo' }, { ok: true, texto: 'ok', motivo: null }, { problemas: [], observacoes: [] }],
      [
        'chaveRecusada',
        { situacao: 'chaveRecusada' },
        {
          ok: false,
          texto: 'chave recusada',
          motivo: 'a central recusou a AVISOS_CHAVE: rode deploy\\avisos.bat com a chave certa',
        },
        { problemas: ['Central de avisos recusou a chave (AVISOS_CHAVE)'], observacoes: [] },
      ],
      [
        'monitorNaoCadastrado',
        { situacao: 'monitorNaoCadastrado' },
        {
          ok: false,
          texto: 'monitor não cadastrado',
          motivo: 'o monitor servico não está cadastrado no projeto da central',
        },
        { problemas: ['Central de avisos: o monitor servico não está cadastrado'], observacoes: [] },
      ],
      [
        'semResposta',
        { situacao: 'semResposta', desde: DESDE },
        {
          ok: false,
          texto: 'sem resposta desde 10h47',
          motivo: 'sem internet, proxy errado ou a central fora; os relatos esperam (até 100)',
        },
        { problemas: [], observacoes: ['Central de avisos sem resposta desde 10h47'] },
      ],
    ];

    it.each(linhas)('conferirCentral e estadoNaTela: %s', (_nome, estado, naTela, achados) => {
      expect(estadoNaTela(estado)).toEqual(naTela);
      expect(conferirCentral(estado)).toEqual(achados);
    });

    it('o passo 7 é "central de avisos" e lê o estado guardado, sem pedido à rede', async () => {
      // A central de verdade, ligada, com um `buscar` que conta os pedidos: a conferência não faz nenhum.
      const buscar = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
      const real = new CentralDeAvisos({
        url: 'https://avisos.exemplo',
        chave: 'ntv_chave-do-teste',
        maquina: 'PC-DO-AR',
        versao: '0.0.1',
        log,
        buscar,
      });
      const servico = await subir({ central: real });
      await servico.armar(gradeOk());

      const resultado = await conferir(servico);

      expect(resultado).toMatchObject({ problemas: [], observacoes: [] });
      expect(buscar).not.toHaveBeenCalled();

      // Um passo que lança é nomeado como "central de avisos", e os outros seguem.
      jest.spyOn(real, 'estado').mockImplementation(() => {
        throw new Error('estado quebrou');
      });
      expect((await conferir(servico)).problemas).toEqual(['conferência de central de avisos falhou: estado quebrou']);
      real.encerrar();
    });
  });

  describe('um passo que lança não derruba os outros', () => {
    it('disco: "conferência de disco falhou", e a central de avisos ainda é conferida', async () => {
      central.situacao = { situacao: 'desligada' };
      const servico = await subir();
      await servico.armar(gradeOk());
      espacoLivre = new Error('ENOENT: no such file or directory, statfs');

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['conferência de disco falhou: ENOENT: no such file or directory, statfs']);
      expect(resultado.observacoes).toEqual(['Central de avisos desligada: os avisos só vão para o log']);
    });

    it('grade armada com item sem o congelado: arquivos e conflitos falham, e vMix, NTV-GC e a central rodam', async () => {
      central.situacao = { situacao: 'monitorNaoCadastrado' };
      const servico = await subir();
      await servico.rascunho([gravadoRascunho('jornal', 'Jornal', '09:00:00', arquivo('D:\\jornal.mp4'))]);
      await servico.grades.update({ data: SABADO }, { armada: true });

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual([
        'conferência de arquivos falhou: o item "Jornal" está sem o que foi congelado ao armar',
        'conferência de conflitos falhou: o item "Jornal" não está congelado (a grade precisa estar armada)',
        'Central de avisos: o monitor servico não está cadastrado',
      ]);
      expect(vmixEstado).toHaveBeenCalledTimes(1);
      expect(gcs.listar).toHaveBeenCalledTimes(1);
    });

    it('listar que lança em vez de rejeitar também é "não responde"', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      gcs.listar.mockImplementation(() => {
        throw new Error('listar quebrou');
      });

      const resultado = await conferir(servico);

      expect(resultado.problemas).toEqual(['NTV-GC não responde (listar quebrou)']);
    });
  });

  describe('o evento e o aviso', () => {
    it('toda conferência grava o evento "conferencia" com o texto, na data conferida', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      vmixEstado.mockResolvedValue({ ...VMIX_OK, externo: false });

      const resultado = await conferir(servico);

      const eventos = await servico.eventos.daData(SABADO);
      expect(eventos).toEqual([
        expect.objectContaining({
          data: SABADO,
          em: EM,
          tipo: 'conferencia',
          texto: textoDaConferencia(resultado),
        }),
      ]);
      expect(eventos[0].texto).toBe(
        '12h00 — conferência de sábado 12/12: 1 problema\n• a saída externa (SDI) do vMix está desligada',
      );
    });

    it('sem grade também grava o evento', async () => {
      const servico = await subir();

      await conferir(servico);

      expect((await servico.eventos.daData(SABADO)).map((e) => [e.tipo, e.texto])).toEqual([
        ['conferencia', '12h00 — conferência de sábado 12/12: 1 problema\n• não há grade de sábado 12/12'],
      ]);
    });

    it('conferência pedida pela tela não manda aviso; a agendada manda', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());

      const daTela = await servico.pedir({ data: SABADO });
      expect(daTela.status).toBe(200);
      expect(avisos.enviar).not.toHaveBeenCalled();

      const resultado = await conferir(servico, true);

      expect(avisos.enviar).toHaveBeenCalledTimes(1);
      expect(avisos.enviar).toHaveBeenCalledWith(
        {
          chave: `conferencia:${SABADO}:${EM}`,
          texto: '12h00 — conferência de sábado 12/12: OK',
          em: EM,
          tipo: 'conferenciaOk',
        },
        SABADO,
      );
      expect(resultado.problemas).toEqual([]);
    });

    it('com problema, o aviso é do tipo conferenciaAntes; a data é a conferida', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      vmixEstado.mockResolvedValue({ ...VMIX_OK, externo: false });

      const resultado = await conferir(servico, true);

      expect(resultado.problemas).toHaveLength(1);
      expect(avisos.enviar).toHaveBeenCalledTimes(1);
      expect(avisos.enviar).toHaveBeenCalledWith(
        {
          chave: `conferencia:${SABADO}:${EM}`,
          texto: '12h00 — conferência de sábado 12/12: 1 problema\n• a saída externa (SDI) do vMix está desligada',
          em: EM,
          tipo: 'conferenciaAntes',
        },
        SABADO,
      );
    });

    it('o aviso leva o mesmo texto do evento, com as observações', async () => {
      central.situacao = { situacao: 'desligada' };
      const servico = await subir();
      await servico.armar(gradeOk());

      await conferir(servico, true);

      const texto =
        '12h00 — conferência de sábado 12/12: OK\nObservações:\n• Central de avisos desligada: os avisos só vão para o log';
      expect(avisos.enviar).toHaveBeenCalledWith(
        { chave: `conferencia:${SABADO}:${EM}`, texto, em: EM, tipo: 'conferenciaOk' },
        SABADO,
      );
      expect((await servico.eventos.daData(SABADO)).map((e) => e.texto)).toEqual([texto]);
    });

    it('aviso que falha: vai para o log e o resultado volta', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      avisos.enviar.mockRejectedValue(new Error('fila quebrou'));

      await expect(conferir(servico, true)).resolves.toMatchObject({ problemas: [] });

      expect(linhasDoLog).toEqual([expect.stringContaining('fila quebrou')]);
    });

    it('evento que não grava: vai para o log, o aviso sai e o resultado volta', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());
      jest.spyOn(servico.eventos, 'registrar').mockRejectedValueOnce(new Error('disco cheio'));

      await expect(conferir(servico, true)).resolves.toMatchObject({ problemas: [] });

      expect(linhasDoLog).toEqual([expect.stringContaining('disco cheio')]);
      expect(avisos.enviar).toHaveBeenCalledTimes(1);
    });
  });

  describe('POST /api/conferencia', () => {
    it('devolve o resultado, sem aviso', async () => {
      const servico = await subir();
      await servico.armar(gradeOk());

      const res = await servico.pedir({ data: SABADO });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: SABADO, em: EM, problemas: [], observacoes: [] });
      expect(avisos.enviar).not.toHaveBeenCalled();
    });

    it.each([
      ['campo que não é da conferência', { data: SABADO, avisar: true }, 'avisar: campo desconhecido (os aceitos aqui são: data)'],
      ['sem a data', {}, 'data: obrigatório'],
      ['data que não existe', { data: '2026-02-30' }, expect.stringMatching(/^data: data inválida "2026-02-30"; use AAAA-MM-DD/)],
      ['data que não é texto', { data: 20261212 }, 'data: deve ser um texto entre aspas'],
      ['corpo que não é um objeto', [SABADO], expect.stringMatching(/^data: o corpo precisa ser um objeto/)],
    ])('%s: 400, com o caminho do campo', async (_caso, corpo, mensagem) => {
      const servico = await subir();

      const res = await servico.pedir(corpo);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ statusCode: 400, message: [mensagem] });
      expect(vmixEstado).not.toHaveBeenCalled();
      expect(await servico.eventos.daData(SABADO)).toEqual([]);
    });

    it('sem corpo: 400 pedindo a data', async () => {
      const servico = await subir();

      const res = await servico.teste.http.post('/api/conferencia').set('Content-Type', 'application/json');

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ statusCode: 400, message: ['data: obrigatório'] });
    });
  });

  describe('GET /api/servicos', () => {
    it('os três respondendo: ok, sem motivo', async () => {
      const servico = await subir();

      const res = await servico.teste.http.get('/api/servicos');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        vmix: { ok: true, motivo: null },
        ntvGc: { ok: true, motivo: null },
        avisos: { ok: true, texto: 'ok', motivo: null },
        telegram: null,
      });
    });

    it('NTV-GC fora dá ok false com o motivo, e responde 200', async () => {
      const servico = await subir();
      gcs.listar.mockRejectedValue(new Error('NTV-GC listar: ECONNREFUSED'));

      const res = await servico.teste.http.get('/api/servicos');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        vmix: { ok: true, motivo: null },
        ntvGc: { ok: false, motivo: 'NTV-GC listar: ECONNREFUSED' },
        avisos: { ok: true, texto: 'ok', motivo: null },
        telegram: null,
      });
    });

    it('vMix fora e a central recusando a chave: cada um com o seu motivo; a central desligada: ok null', async () => {
      const servico = await subir();
      vmixEstado.mockRejectedValue(new Error('vMix estado: sem resposta em 2000 ms'));
      central.situacao = { situacao: 'chaveRecusada' };

      expect((await servico.teste.http.get('/api/servicos')).body).toEqual({
        vmix: { ok: false, motivo: 'vMix estado: sem resposta em 2000 ms' },
        ntvGc: { ok: true, motivo: null },
        avisos: {
          ok: false,
          texto: 'chave recusada',
          motivo: 'a central recusou a AVISOS_CHAVE: rode deploy\\avisos.bat com a chave certa',
        },
        telegram: null,
      });

      central.situacao = { situacao: 'desligada' };
      expect((await servico.teste.http.get('/api/servicos')).body.avisos).toEqual({
        ok: null,
        texto: 'desligada',
        motivo: 'sem AVISOS_URL ou AVISOS_CHAVE no serviço: rode deploy\\avisos.bat',
      });
    });

    it('os dois são chamados juntos: um que demora não segura o outro', async () => {
      const servico = await subir();
      let soltarVmix!: () => void;
      vmixEstado.mockReturnValue(new Promise((resolve) => (soltarVmix = () => resolve(VMIX_OK))));

      const pedido = servico.teste.http.get('/api/servicos').then((r) => r);
      await ate(() => gcs.listar.mock.calls.length === 1);
      soltarVmix();

      expect((await pedido).status).toBe(200);
    });

    it('um serviço que lança sem devolver uma promessa também vira ok false', async () => {
      const servico = await subir();
      vmixEstado.mockImplementation(() => {
        throw new Error('vMix quebrou');
      });

      const res = await servico.teste.http.get('/api/servicos');

      expect(res.status).toBe(200);
      expect(res.body.vmix).toEqual({ ok: false, motivo: 'vMix quebrou' });
    });

    it('a central é lida a cada pedido, do estado guardado: o vMix e o NTV-GC continuam perguntados a cada pedido', async () => {
      const servico = await subir();
      const estado = jest.spyOn(central, 'estado');

      await servico.teste.http.get('/api/servicos');
      central.situacao = { situacao: 'semResposta', desde: Date.parse('2026-12-10T11:58:00-03:00') };
      const segundo = await servico.teste.http.get('/api/servicos');

      expect(estado).toHaveBeenCalledTimes(2);
      expect(segundo.body.avisos.texto).toBe('sem resposta desde 11h58');
      expect(vmixEstado).toHaveBeenCalledTimes(2);
      expect(gcs.listar).toHaveBeenCalledTimes(2);
    });
  });

  describe('a chave da central', () => {
    const CHAVE = 'ntv_chave-secreta-do-teste';

    it('a central recusando a chave: a conferência e /api/servicos dizem isso, e nada do que o serviço responde ou grava leva a chave', async () => {
      const buscar = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () =>
        new Response(JSON.stringify({ erro: `chave ${CHAVE} recusada` }), { status: 401 }),
      );
      const real = new CentralDeAvisos({
        url: 'https://avisos.exemplo',
        chave: CHAVE,
        maquina: 'PC-DO-AR',
        versao: '0.0.1',
        log,
        buscar,
      });
      try {
        const servico = await subir({ central: real, avisos: real });
        await servico.armar(gradeOk());
        // O primeiro pedido à central (o sinal de vida) volta 401.
        real.manterSinal(true);
        await ate(() => real.estado().situacao === 'chaveRecusada');

        const conferencia = await servico.pedir({ data: SABADO });
        const servicos = await servico.teste.http.get('/api/servicos');

        expect(conferencia.body.problemas).toEqual(['Central de avisos recusou a chave (AVISOS_CHAVE)']);
        expect(servicos.body.avisos).toEqual({
          ok: false,
          texto: 'chave recusada',
          motivo: 'a central recusou a AVISOS_CHAVE: rode deploy\\avisos.bat com a chave certa',
        });
        const tudo = JSON.stringify([
          conferencia.body,
          servicos.body,
          await servico.eventos.daData(SABADO),
          linhasDoLog,
        ]);
        expect(buscar).toHaveBeenCalled();
        expect(tudo).not.toContain(CHAVE);
      } finally {
        real.encerrar();
      }
    });
  });

  describe('GET /api/gcs', () => {
    it('GET /api/gcs devolve a lista do NTV-GC', async () => {
      const servico = await subir();
      gcs.listar.mockResolvedValue([
        { id: 'gc1', nome: 'Lower third', ativo: true },
        { id: 'gc2', nome: null, ativo: false },
      ]);

      const res = await servico.teste.http.get('/api/gcs');

      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        { id: 'gc1', nome: 'Lower third', ativo: true },
        { id: 'gc2', nome: null, ativo: false },
      ]);
    });

    it('NTV-GC fora: 422 com o motivo', async () => {
      const servico = await subir();
      gcs.listar.mockRejectedValue(new Error('NTV-GC listar: HTTP 500'));

      const res = await servico.teste.http.get('/api/gcs');

      expect(res.status).toBe(422);
      expect(res.body).toEqual({ statusCode: 422, message: ['NTV-GC não respondeu (NTV-GC listar: HTTP 500)'] });
    });
  });
});

describe('textoDaConferencia', () => {
  const resultado = (problemas: string[], observacoes: string[] = []): ResultadoConferencia => ({
    data: SABADO,
    em: Date.parse('2026-12-11T18:05:00-03:00'),
    problemas,
    observacoes,
  });

  it('sem problema: OK, na hora da conferência e no dia da grade', () => {
    expect(textoDaConferencia(resultado([]))).toBe('18h05 — conferência de sábado 12/12: OK');
  });

  it('o plural segue a contagem', () => {
    expect(textoDaConferencia(resultado(['a']))).toBe('18h05 — conferência de sábado 12/12: 1 problema\n• a');
    expect(textoDaConferencia(resultado(['a', 'b']))).toBe('18h05 — conferência de sábado 12/12: 2 problemas\n• a\n• b');
  });

  it('o bloco "Observações" só aparece quando há alguma, depois dos problemas', () => {
    expect(textoDaConferencia(resultado([], ['x']))).toBe('18h05 — conferência de sábado 12/12: OK\nObservações:\n• x');
    expect(textoDaConferencia(resultado(['a', 'b'], ['x', 'y']))).toBe(
      '18h05 — conferência de sábado 12/12: 2 problemas\n• a\n• b\nObservações:\n• x\n• y',
    );
  });
});
