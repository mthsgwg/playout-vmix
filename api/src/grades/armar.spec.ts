import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Registrador } from '../adaptadores/registrador';
import { EstadoVmix, InputVmix } from '../adaptadores/vmix/estado-vmix';
import { InfoArquivo, SistemaDeArquivos } from '../midia/arquivos';
import { LeitorDeMidia } from '../midia/leitor-de-midia';
import { EdicaoRecusada, Instante } from '../motor';
import { h } from '../motor/testes/tempo';
import { FatoSalvo } from '../no-ar/fato.entity';
import { PlayoutService } from '../no-ar/playout.service';
import { Evento } from '../servico/evento.entity';
import { EventosService } from '../servico/eventos.service';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { criarRuntimeDeTeste, RuntimeDeTeste } from '../servico/testes/runtime-de-teste';
import { GradeEntidade } from './grade.entity';
import { GradeSalva, ItemDia, Previa } from './tipos';

const SABADO = '2026-12-12';
/** Um horário do sábado. */
const t = (hora: string): Instante => h(`${SABADO} ${hora}`);
const QUINTA = '2026-12-10T12:00:00-03:00';
const noSabado = (hora: string): string => `${SABADO}T${hora}-03:00`;
const RECENTE = Date.parse('2026-12-10T10:00:00-03:00');
const ANTES = Date.parse('2026-12-03T10:00:00-03:00');
const MIN = 60_000;

const pasta = (caminho: string) => ({ tipo: 'pasta', caminho });
const arquivo = (caminho: string) => ({ tipo: 'arquivo', caminho });
const inicioEm = (horario: string | null) => (horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario });

/** Os itens como a tela os manda. */
const gravado = (id: string, nome: string, horario: string | null, origem: object) => ({
  id,
  nome,
  tipo: 'gravado',
  inicio: inicioEm(horario),
  origem,
});
const live = (id: string, nome: string, horario: string, limite: string, input: string, reserva: object | null) => ({
  id,
  nome,
  tipo: 'live',
  inicio: inicioEm(horario),
  input,
  limite,
  reserva,
});

/** O item Rede Minas como a tela o manda: sem arquivo nem input, com `gravar: false` e `gcs: []`. */
const redeMinas = (id: string, horario: string | null) => ({
  id,
  nome: 'Rede Minas',
  tipo: 'rede',
  inicio: inicioEm(horario),
  gravar: false,
  gcs: [],
});

const arq = (caminho: string, modificadoEm = RECENTE, tamanho = 1000): InfoArquivo => ({
  caminho,
  modificadoEm,
  tamanho,
});

const inputVmix = (number: number, key: string, title: string, type: string): InputVmix => ({
  key,
  number,
  title,
  type,
  state: 'Running',
  posicaoMs: 0,
  duracaoMs: 0,
  meterF1: 0,
  meterF2: 0,
});

/** O vMix do preset: fora de ordem de número, com um input `PO·` que o playout carregou. */
const ESTADO: EstadoVmix = {
  versao: '29.0.0.0',
  edicao: '4K',
  inputs: [
    inputVmix(4, 'KEY-SRT', 'SRT Missa', 'SRT'),
    inputVmix(1, 'KEY-RM', 'Rede Minas', 'Capture'),
    inputVmix(3, 'KEY-PO', 'PO·G:jornal·0123abcd', 'Video'),
    inputVmix(2, 'KEY-CONT', 'Contingência', 'VideoList'),
    inputVmix(5, 'KEY-SRT2', 'SRT Culto', 'SRT'),
  ],
  ativo: 1,
  externo: true,
  gravando: false,
};

interface Servico {
  teste: AppDeTeste;
  playout: PlayoutService;
  rt: RuntimeDeTeste;
  grades: Repository<GradeEntidade>;
  eventos: Repository<Evento>;
  /** Acerta o relógio das portas falsas e dá um ciclo do runtime. */
  ciclo(agora: Instante): Promise<void>;
}

describe('armar, desarmar e editar a grade armada', () => {
  /** O disco falso: as pastas por caminho e os arquivos soltos que `info` acha. */
  let pastas: Record<string, InfoArquivo[]>;
  let soltos: InfoArquivo[];
  /** A duração que o ffprobe falso lê de cada caminho (padrão 30 min), ou o erro dele. */
  let duracoes: Record<string, number | Error>;
  const arquivos: SistemaDeArquivos = {
    info: jest.fn(async (caminho: string) => {
      const achado = soltos.find((a) => a.caminho === caminho);
      if (!achado) throw new Error(`o arquivo "${caminho}" não existe`);
      return achado;
    }),
    listar: jest.fn(async (caminho: string) => {
      const lista = pastas[caminho];
      if (!lista) throw new Error(`a pasta "${caminho}" não existe`);
      return lista;
    }),
    espacoLivre: jest.fn(async () => 0),
  };
  const midia = { duracaoMs: jest.fn<Promise<number>, [string]>() } satisfies LeitorDeMidia;
  const vmixEstado = jest.fn<Promise<EstadoVmix>, []>();
  const abertos: AppDeTeste[] = [];
  /** As gravações presas que um teste que falhou deixou presas: soltas antes de fechar o serviço. */
  const presas: Array<() => void> = [];

  beforeEach(() => {
    jest.clearAllMocks();
    pastas = {};
    soltos = [];
    duracoes = {};
    midia.duracaoMs.mockImplementation(async (caminho) => {
      const lida = duracoes[caminho] ?? 30 * MIN;
      if (lida instanceof Error) throw lida;
      return lida;
    });
    vmixEstado.mockResolvedValue(ESTADO);
  });

  afterEach(async () => {
    for (const soltar of presas.splice(0)) soltar();
    for (const aberto of abertos.splice(0)) await aberto.fechar();
  });

  async function subir(agora = QUINTA, log?: Registrador, banco?: string): Promise<Servico> {
    const rt = criarRuntimeDeTeste();
    const teste = await criarAppDeTeste({
      agora,
      banco,
      dependencias: {
        arquivos,
        midia,
        vmixEstado,
        criarRuntime: rt.criarRuntime,
        avisos: rt.avisos,
        ...(log ? { log } : {}),
      },
    });
    abertos.push(teste);
    const playout = teste.app.get(PlayoutService);
    return {
      teste,
      playout,
      rt,
      grades: teste.app.get(getRepositoryToken(GradeEntidade)),
      eventos: teste.app.get(getRepositoryToken(Evento)),
      async ciclo(instante) {
        rt.vmix.agora = instante;
        rt.gc.agora = instante;
        await playout.runtime.ciclo(instante);
      },
    };
  }

  /** O rascunho do sábado, pelo caminho da tela: o modelo do sábado e a grade gerada dele. */
  async function rascunho(servico: Servico, itens: object[], gravacoes: object[] = []): Promise<GradeSalva> {
    expect((await servico.teste.http.put('/api/modelos/6').send({ itens, gravacoes })).status).toBe(200);
    const gerar = await servico.teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
    expect(gerar.status).toBe(200);
    return gerar.body as GradeSalva;
  }

  async function armada(servico: Servico, itens: object[], gravacoes: object[] = []): Promise<GradeSalva> {
    await rascunho(servico, itens, gravacoes);
    const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
    expect(res.status).toBe(200);
    return res.body.grade as GradeSalva;
  }

  const guardada = async (servico: Servico) => servico.grades.findOneByOrFail({ data: SABADO });
  const textosDosEventos = async (servico: Servico) =>
    (await servico.eventos.find({ order: { id: 'ASC' } })).map((e) => `${e.tipo}: ${e.texto}`);
  /** O PUT da grade com os itens e gravações que a tela tem (o corpo do GET, com o `congelado` que ela devolve). */
  const editar = (servico: Servico, grade: { itens: object[]; gravacoes: object[] }) =>
    servico.teste.http.put(`/api/grades/${SABADO}`).send({ itens: grade.itens, gravacoes: grade.gravacoes });

  describe('POST /api/grades/:data/armar', () => {
    it('armar congela o episódio da pasta, a duração do ffprobe e a key do input da live', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4', ANTES), arq('D:\\Jornal\\ep-2.mp4', RECENTE, 2000)];
      soltos = [arq('D:\\reserva.mp4', RECENTE, 500)];
      duracoes = { 'D:\\Jornal\\ep-2.mp4': 25 * MIN, 'D:\\reserva.mp4': 20 * MIN };
      await rascunho(servico, [
        gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal')),
        live('missa', 'Missa', '10:00', '11:30', 'srt  missa', arquivo('D:\\reserva.mp4')),
      ]);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(200);
      expect(res.body.conflitos).toEqual([]);
      const { grade } = res.body;
      expect(grade).toMatchObject({ data: SABADO, armada: true, armadaEm: Date.parse(QUINTA) });
      expect(grade.itens.map((i: ItemDia) => i.congelado)).toEqual([
        {
          tipo: 'gravado',
          arquivo: { caminho: 'D:\\Jornal\\ep-2.mp4', modificadoEm: RECENTE, tamanho: 2000, duracaoMs: 25 * MIN },
        },
        {
          tipo: 'live',
          inputKey: 'KEY-SRT',
          reserva: { caminho: 'D:\\reserva.mp4', modificadoEm: RECENTE, tamanho: 500, duracaoMs: 20 * MIN },
        },
      ]);
      expect(vmixEstado).toHaveBeenCalledTimes(1);
      expect((await servico.teste.http.get(`/api/grades/${SABADO}`)).body.grade).toEqual(grade);
      expect(await textosDosEventos(servico)).toEqual(['armar: 12h00 — grade de sábado 12/12 armada (2 itens)']);

      // O runtime já tem a grade: 10 min antes do primeiro item, o motor dela nasce, com a key da live.
      await servico.ciclo(t('05:50'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      expect(servico.playout.runtime.motor?.grade.itens[1]).toMatchObject({ tipo: 'live', inputSrt: 'KEY-SRT' });
    });

    it('armar com dois arquivos que não abrem: 422 com os dois itens', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\jornal.mp4'), arq('D:\\show.mp4')];
      duracoes = {
        'D:\\abertura.mp4': new Error('o arquivo "D:\\abertura.mp4" não abriu: moov atom not found'),
        'D:\\show.mp4': new Error('o arquivo "D:\\show.mp4" não abriu: Invalid data found when processing input'),
      };
      await rascunho(servico, [
        gravado('abertura', 'Abertura', '06:00', arquivo('D:\\abertura.mp4')),
        gravado('jornal', 'Jornal', null, arquivo('D:\\jornal.mp4')),
        gravado('show', 'Show', null, arquivo('D:\\show.mp4')),
      ]);
      const antes = await guardada(servico);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(422);
      expect(res.body).toEqual({
        statusCode: 422,
        message: [
          '"Abertura": o arquivo "D:\\abertura.mp4" não abriu: moov atom not found',
          '"Show": o arquivo "D:\\show.mp4" não abriu: Invalid data found when processing input',
        ],
      });
      expect(midia.duracaoMs).toHaveBeenCalledTimes(3);
      expect(await guardada(servico)).toEqual(antes);
      expect(await textosDosEventos(servico)).toEqual([]);
    });

    it('armar com a pasta vazia e o arquivo que sumiu: 422 com o motivo de cada um', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\leia-me.txt')];
      await rascunho(servico, [
        gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal')),
        gravado('show', 'Show', null, arquivo('D:\\show.mp4')),
      ]);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(422);
      expect(res.body.message).toEqual([
        '"Jornal": a pasta "D:\\Jornal" não tem nenhum vídeo',
        '"Show": o arquivo "D:\\show.mp4" não existe',
      ]);
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it('armar com um vídeo da pasta que não dá para ler: 422 com o nome dele, e a grade não arma', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4', ANTES), arq('D:\\Jornal\\ep-2.mp4', RECENTE)];
      await rascunho(servico, [gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal'))]);
      const antes = await guardada(servico);
      // O disco de verdade rejeita assim (`ArquivosDoDisco.listar`) quando um vídeo da pasta não pode ser lido.
      jest.mocked(arquivos.listar).mockRejectedValueOnce(new Error('não deu para ler o vídeo "D:\\Jornal\\ep-2.mp4" (EBUSY)'));

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(422);
      expect(res.body.message).toEqual(['"Jornal": não deu para ler o vídeo "D:\\Jornal\\ep-2.mp4" (EBUSY)']);
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(await guardada(servico)).toEqual(antes);
      expect(await textosDosEventos(servico)).toEqual([]);
    });

    it('cortes maiores que o episódio congelado: 400 com o texto do problema', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4')];
      const cortes = { inicioMs: 25 * MIN, fimMs: 10 * MIN };
      await rascunho(servico, [{ ...gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal')), cortes }]);
      const antes = await guardada(servico);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(400);
      // O texto dos cortes, e não o genérico do `validarGrade` ("a duração do arquivo precisa ser maior que zero").
      expect(res.body).toEqual({
        statusCode: 400,
        message: ['"Jornal": os cortes somam 35:00 e o vídeo "ep-1.mp4" tem 30:00: não sobra nada para o ar'],
      });
      expect(await guardada(servico)).toEqual(antes);
      expect(await textosDosEventos(servico)).toEqual([]);
    });

    it('armar com cortes que cabem: o item guarda os cortes e o motor recebe a duração cortada', async () => {
      const servico = await subir();
      soltos = [arq('D:\\jornal.mp4')];
      const cortes = { inicioMs: 10_000, fimMs: 5000 };
      await rascunho(servico, [{ ...gravado('jornal', 'Jornal', '06:00', arquivo('D:\\jornal.mp4')), cortes }]);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(200);
      expect(res.body.grade.itens[0]).toMatchObject({
        cortes,
        congelado: { tipo: 'gravado', arquivo: { caminho: 'D:\\jornal.mp4', duracaoMs: 30 * MIN } },
      });
      expect((await servico.teste.http.get(`/api/grades/${SABADO}`)).body.grade.itens[0].cortes).toEqual(cortes);
      await servico.ciclo(t('05:50'));
      expect(servico.playout.runtime.motor?.grade.itens[0]).toMatchObject({
        arquivo: { caminho: 'D:\\jornal.mp4', duracaoMs: 30 * MIN - 15_000, inicioMs: 10_000 },
      });
    });

    it('armar com a Rede Minas no meio: congela { tipo: "rede" } sem ler o vMix, o disco nem o ffprobe dela', async () => {
      const servico = await subir();
      soltos = [arq('D:\\a.mp4'), arq('D:\\b.mp4')];
      await rascunho(servico, [
        gravado('A', 'A', '08:00', arquivo('D:\\a.mp4')),
        redeMinas('R', '09:00'),
        gravado('B', 'B', '14:00', arquivo('D:\\b.mp4')),
      ]);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(200);
      expect(res.body.conflitos).toEqual([]);
      expect(res.body.grade.itens[1]).toMatchObject({ id: 'R', tipo: 'rede', congelado: { tipo: 'rede' } });
      expect(res.body.grade.itens[1].congelado).toEqual({ tipo: 'rede' });
      expect((await guardada(servico)).itens[1].congelado).toEqual({ tipo: 'rede' });
      // Nada é lido por causa dela: só os dois gravados vão ao disco e ao ffprobe, e sem live o vMix nem é lido.
      expect(vmixEstado).not.toHaveBeenCalled();
      expect(jest.mocked(arquivos.info).mock.calls).toEqual([['D:\\a.mp4'], ['D:\\b.mp4']]);
      expect(midia.duracaoMs.mock.calls).toEqual([['D:\\a.mp4'], ['D:\\b.mp4']]);

      // O item que vai ao motor: só as chaves do item Rede Minas, o horário das 09:00 do sábado.
      await servico.ciclo(t('07:50'));
      expect(servico.playout.runtime.motor?.grade.itens[1]).toStrictEqual({
        id: 'R',
        nome: 'Rede Minas',
        tipo: 'rede',
        inicio: { tipo: 'fixo', horario: t('09:00') },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
      });
    });

    it('armar sem live não lê o vMix', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4')];
      await rascunho(servico, [gravado('abertura', 'Abertura', '06:00', arquivo('D:\\abertura.mp4'))]);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(200);
      expect(vmixEstado).toHaveBeenCalledTimes(0);
      expect(await textosDosEventos(servico)).toEqual(['armar: 12h00 — grade de sábado 12/12 armada (1 item)']);
    });

    it('armar com live e vMix fora: 422', async () => {
      const servico = await subir();
      vmixEstado.mockRejectedValue(new Error('vMix estado: sem resposta em 2000 ms'));
      await rascunho(servico, [live('missa', 'Missa', '10:00', '11:30', 'SRT Missa', null)]);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(422);
      expect(res.body).toEqual({
        statusCode: 422,
        message: [
          'vMix não respondeu (vMix estado: sem resposta em 2000 ms); as lives precisam do vMix para achar o input',
        ],
      });
      expect(vmixEstado).toHaveBeenCalledTimes(1);
      expect((await guardada(servico)).armada).toBe(false);
    });

    it('armar com o input da live que não existe, ou que é um PO·: 422 com o item', async () => {
      const servico = await subir();
      await rascunho(servico, [
        live('missa', 'Missa', '10:00', '11:00', 'SRT Outra', null),
        live('culto', 'Culto', '11:00', '12:00', '3', null),
      ]);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(422);
      expect(res.body.message).toEqual([
        '"Missa": não achei o input "SRT Outra" no vMix',
        '"Culto": o input 3 "PO·G:jornal·0123abcd" tem título começando por "PO·", que é só dos inputs que o ' +
          'playout cria e apaga; renomeie-o no vMix',
      ]);
      expect(vmixEstado).toHaveBeenCalledTimes(1);
    });

    it('armar grade que já começou: 409', async () => {
      const servico = await subir(noSabado('06:00:00'));
      soltos = [arq('D:\\abertura.mp4')];
      await rascunho(servico, [gravado('abertura', 'Abertura', '06:00', arquivo('D:\\abertura.mp4'))]);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        message: [
          'a grade de 12/12 já começou às 06h00; armar agora assumiria o vMix no meio dela. Tire os itens que já ' +
            'passaram e arme de novo',
        ],
      });
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect((await guardada(servico)).armada).toBe(false);
    });

    it('armar quando a grade começa durante o ffprobe: 409, e ela fica sem armar', async () => {
      const servico = await subir(noSabado('05:59:58'));
      soltos = [arq('D:\\abertura.mp4')];
      await rascunho(servico, [gravado('abertura', 'Abertura', '06:00', arquivo('D:\\abertura.mp4'))]);
      midia.duracaoMs.mockImplementationOnce(async () => {
        servico.teste.relogio.avancar(5_000);
        return 30 * MIN;
      });
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(409);
      expect(res.body.message[0]).toMatch(/^a grade de 12\/12 já começou às 06h00/);
      expect((await guardada(servico)).armada).toBe(false);
    });

    it('sem grade: 404; já armada: 409; sem itens: 400', async () => {
      const servico = await subir();
      const semGrade = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(semGrade.status).toBe(404);
      expect(semGrade.body).toEqual({ statusCode: 404, message: ['não há grade de sábado 12/12'] });

      soltos = [arq('D:\\abertura.mp4')];
      await armada(servico, [gravado('abertura', 'Abertura', '06:00', arquivo('D:\\abertura.mp4'))]);
      const deNovo = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(deNovo.status).toBe(409);
      expect(deNovo.body).toEqual({ statusCode: 409, message: ['a grade já está armada'] });

      await servico.grades.update({ data: SABADO }, { armada: false, armadaEm: null, itens: [] });
      const vazia = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(vazia.status).toBe(400);
      expect(vazia.body).toEqual({ statusCode: 400, message: ['a grade não tem itens para armar'] });
    });

    it(':data inválida: 400', async () => {
      const servico = await subir();
      const res = await servico.teste.http.post('/api/grades/2026-02-30/armar').send({});
      expect(res.status).toBe(400);
      expect(res.body.message[0]).toMatch(/^data: data inválida "2026-02-30"/);
    });

    it('armado por outro pedido durante o ffprobe: 409, e o que o outro armou fica', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4')];
      await rascunho(servico, [gravado('abertura', 'Abertura', '06:00', arquivo('D:\\abertura.mp4'))]);
      midia.duracaoMs.mockImplementationOnce(async () => {
        await servico.grades.update({ data: SABADO }, { armada: true, armadaEm: 1 });
        return 30 * MIN;
      });
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual(['a grade já está armada']);
      expect(await guardada(servico)).toMatchObject({ armada: true, armadaEm: 1 });
      expect(await textosDosEventos(servico)).toEqual([]);
    });

    it('rascunho editado durante o ffprobe: 409, e a edição não se perde', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4')];
      await rascunho(servico, [gravado('abertura', 'Abertura', '06:00', arquivo('D:\\abertura.mp4'))]);
      const editado = { itens: [gravado('abertura', 'Abertura nova', '07:00', arquivo('D:\\abertura.mp4'))] };
      midia.duracaoMs.mockImplementationOnce(async () => {
        servico.teste.relogio.avancar(1_000);
        expect((await servico.teste.http.put(`/api/grades/${SABADO}`).send(editado)).status).toBe(200);
        return 30 * MIN;
      });
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual(['a grade de sábado 12/12 mudou enquanto era armada; confira e arme de novo']);
      expect(await guardada(servico)).toMatchObject({ armada: false, itens: [{ nome: 'Abertura nova' }] });
    });

    it('armar devolve os conflitos em texto', async () => {
      const servico = await subir();
      soltos = [arq('D:\\a.mp4'), arq('D:\\b.mp4')];
      duracoes = { 'D:\\a.mp4': 36 * MIN, 'D:\\b.mp4': 30 * MIN };
      await rascunho(
        servico,
        [gravado('a', 'A', '13:00', arquivo('D:\\a.mp4')), gravado('b', 'B', '13:30', arquivo('D:\\b.mp4'))],
        [{ horario: '12:55', comando: 'iniciar' }],
      );
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(200);
      expect(res.body.conflitos).toEqual([
        '"A" passa das 13h30 em 6 min',
        'gravação das 12h55: iniciada e nunca parada',
      ]);
      expect((await guardada(servico)).armada).toBe(true);
    });
  });

  describe('POST /api/grades/:data/desarmar', () => {
    it('desarmar a grade no ar: 409', async () => {
      const servico = await subir(noSabado('09:50:00'));
      soltos = [arq('D:\\abertura.mp4')];
      await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      await servico.ciclo(t('09:50'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ statusCode: 409, message: ['a grade está no ar; use Assumir manual'] });
      expect((await guardada(servico)).armada).toBe(true);
    });

    it('desarmar a grade que já começou: 409, e ela segue armada', async () => {
      const servico = await subir(noSabado('09:00:00'));
      soltos = [arq('D:\\abertura.mp4')];
      await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      // Sem ciclo do runtime: o motor não nasceu, então não é a recusa do "no ar".
      servico.teste.relogio.agora = t('10:00');

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        message: ['a grade de sábado 12/12 já começou; desarmar apagaria o registro dela'],
      });
      expect((await guardada(servico)).armada).toBe(true);
      expect(await textosDosEventos(servico)).toEqual(['armar: 09h00 — grade de sábado 12/12 armada (1 item)']);
    });

    it('desarmar um milissegundo antes do primeiro item ainda pode', async () => {
      const servico = await subir(noSabado('09:00:00'));
      soltos = [arq('D:\\abertura.mp4')];
      await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      servico.teste.relogio.agora = t('10:00') - 1;

      expect((await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({})).status).toBe(200);
      expect((await guardada(servico)).armada).toBe(false);
    });

    it('desarmar a grade no ar e já começada: o motivo é o do "no ar"', async () => {
      const servico = await subir(noSabado('09:00:00'));
      soltos = [arq('D:\\abertura.mp4')];
      await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      servico.teste.relogio.agora = t('10:00');
      await servico.ciclo(t('10:00'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ statusCode: 409, message: ['a grade está no ar; use Assumir manual'] });
    });

    it('desarmar volta ao rascunho sem congelado, com evento, e o runtime não a usa mais', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4')];
      const grade = await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      servico.teste.relogio.avancar(60_000);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({});
      expect(res.status).toBe(200);
      const rascunhoDeVolta = {
        ...grade,
        armada: false,
        armadaEm: null,
        itens: grade.itens.map((i) => ({ ...i, congelado: null })),
        versao: Date.parse(QUINTA) + MIN,
      };
      expect(res.body).toEqual(rascunhoDeVolta);
      expect((await servico.teste.http.get(`/api/grades/${SABADO}`)).body.grade).toEqual(rascunhoDeVolta);
      expect(await textosDosEventos(servico)).toEqual([
        'armar: 12h00 — grade de sábado 12/12 armada (1 item)',
        'desarmar: 12h01 — grade de sábado 12/12 desarmada',
      ]);

      await servico.ciclo(t('09:55'));
      expect(servico.playout.dataEmAndamento).toBeNull();
      expect(servico.rt.vmix.chamadas).toEqual([]);

      const deNovo = await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({});
      expect(deNovo.status).toBe(409);
      expect(deNovo.body).toEqual({ statusCode: 409, message: ['a grade de sábado 12/12 não está armada'] });
    });
  });

  describe('PUT /api/grades/:data com a grade armada', () => {
    /** Abertura às 10:00 e o Jornal em seguida, armados; o serviço no sábado às 09:50, com o motor criado. */
    async function noAr(): Promise<{ servico: Servico; grade: GradeSalva }> {
      const servico = await subir(noSabado('09:50:00'));
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\jornal-1.mp4'), arq('D:\\jornal-2.mp4', RECENTE, 4242)];
      duracoes = { 'D:\\jornal-2.mp4': 20 * MIN };
      const grade = await armada(servico, [
        gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4')),
        gravado('jornal', 'Jornal', null, arquivo('D:\\jornal-1.mp4')),
      ]);
      await servico.ciclo(t('09:50'));
      await servico.ciclo(t('10:00'));
      servico.teste.relogio.avancar(15 * MIN);
      jest.clearAllMocks();
      return { servico, grade };
    }

    it('editar a armada: item futuro troca de arquivo e o motor em andamento recebe a grade nova', async () => {
      const { servico, grade } = await noAr();
      const res = await editar(servico, {
        ...grade,
        itens: [grade.itens[0], { ...grade.itens[1], origem: arquivo('D:\\jornal-2.mp4') }],
      });
      expect(res.status).toBe(200);
      expect(res.body.armada).toBe(true);
      expect(res.body.armadaEm).toBe(grade.armadaEm);
      expect(res.body.itens[0]).toEqual(grade.itens[0]);
      expect(res.body.itens[1].congelado).toEqual({
        tipo: 'gravado',
        arquivo: { caminho: 'D:\\jornal-2.mp4', modificadoEm: RECENTE, tamanho: 4242, duracaoMs: 20 * MIN },
      });
      // Só o item que mudou foi ao disco e ao ffprobe.
      expect(midia.duracaoMs.mock.calls).toEqual([['D:\\jornal-2.mp4']]);

      expect(servico.playout.runtime.motor?.grade.itens[1]).toMatchObject({
        id: 'jornal',
        arquivo: { caminho: 'D:\\jornal-2.mp4', duracaoMs: 20 * MIN },
      });
      expect((await servico.teste.http.get(`/api/grades/${SABADO}`)).body.grade).toEqual(res.body);
      expect((await textosDosEventos(servico)).at(-1)).toBe('edicao: 10h05 — grade de 12/12 editada');
    });

    it('editar a armada: a Rede Minas muda de nome e de horário e fica com o congelado, sem disco, ffprobe nem vMix', async () => {
      const servico = await subir();
      soltos = [arq('D:\\a.mp4'), arq('D:\\b.mp4')];
      const grade = await armada(servico, [
        gravado('A', 'A', '08:00', arquivo('D:\\a.mp4')),
        redeMinas('R', '09:00'),
        gravado('B', 'B', '14:00', arquivo('D:\\b.mp4')),
      ]);
      jest.clearAllMocks();

      const nova = { ...grade.itens[1], nome: 'Rede Minas do intervalo', inicio: { tipo: 'fixo' as const, horario: '10:00:00' } };
      const res = await editar(servico, { ...grade, itens: [grade.itens[0], nova, grade.itens[2]] });
      expect(res.status).toBe(200);
      expect(res.body.itens[1]).toMatchObject({ nome: 'Rede Minas do intervalo', congelado: { tipo: 'rede' } });
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(arquivos.info).not.toHaveBeenCalled();
      expect(vmixEstado).not.toHaveBeenCalled();
    });

    it('editar a armada: trocar um gravado por Rede Minas (mesmo id) congela de novo, como Rede Minas', async () => {
      const servico = await subir();
      soltos = [arq('D:\\a.mp4'), arq('D:\\b.mp4')];
      const grade = await armada(servico, [
        gravado('A', 'A', '08:00', arquivo('D:\\a.mp4')),
        gravado('R', 'R', '09:00', arquivo('D:\\a.mp4')),
        gravado('B', 'B', '14:00', arquivo('D:\\b.mp4')),
      ]);
      const res = await editar(servico, {
        ...grade,
        itens: [grade.itens[0], redeMinas('R', '09:00'), grade.itens[2]],
      });
      expect(res.status).toBe(200);
      expect(res.body.itens[1]).toMatchObject({ id: 'R', tipo: 'rede', congelado: { tipo: 'rede' } });
      expect(res.body.itens[1]).not.toHaveProperty('origem');
    });

    it('editar a armada: item que já começou dá 409 com o nome', async () => {
      const { servico, grade } = await noAr();
      const antes = await guardada(servico);
      const res = await editar(servico, {
        ...grade,
        itens: [{ ...grade.itens[0], origem: arquivo('D:\\jornal-2.mp4') }, grade.itens[1]],
      });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ statusCode: 409, message: ['"Abertura" já começou e não pode mudar'] });
      expect(await guardada(servico)).toEqual(antes);
      expect(servico.playout.runtime.motor?.grade.itens[0]).toMatchObject({ arquivo: { caminho: 'D:\\abertura.mp4' } });
      expect((await textosDosEventos(servico)).at(-1)).toMatch(/^armar:/);
    });

    it('mudar o corte do item no ar é 409 (o que já começou)', async () => {
      const { servico, grade } = await noAr();
      const antes = await guardada(servico);
      const res = await editar(servico, {
        ...grade,
        itens: [{ ...grade.itens[0], cortes: { inicioMs: 10_000, fimMs: 0 } }, grade.itens[1]],
      });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ statusCode: 409, message: ['"Abertura" já começou e não pode mudar'] });
      expect(await guardada(servico)).toEqual(antes);
      expect(servico.playout.runtime.motor?.grade.itens[0]).toMatchObject({
        arquivo: { caminho: 'D:\\abertura.mp4', duracaoMs: 30 * MIN },
      });
    });

    it('editar a armada: o corte de um item futuro fica com o episódio (sem ffprobe) e vai ao motor', async () => {
      const { servico, grade } = await noAr();
      const cortes = { inicioMs: 10_000, fimMs: 5000 };
      const res = await editar(servico, { ...grade, itens: [grade.itens[0], { ...grade.itens[1], cortes }] });
      expect(res.status).toBe(200);
      expect(res.body.itens[1]).toMatchObject({ cortes, congelado: grade.itens[1].congelado });
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(arquivos.info).not.toHaveBeenCalled();
      /** O arquivo do Jornal no motor em andamento. */
      const noMotor = (): unknown => {
        const item = servico.playout.runtime.motor?.grade.itens[1];
        return item?.tipo === 'gravado' ? item.arquivo : undefined;
      };
      expect(noMotor()).toStrictEqual({ caminho: 'D:\\jornal-1.mp4', duracaoMs: 30 * MIN - 15_000, inicioMs: 10_000 });

      // Tirar os cortes (mandar sem eles) volta ao arquivo inteiro, sem a chave `cortes` no item.
      const semCortes = await editar(servico, { ...grade, itens: [grade.itens[0], grade.itens[1]] });
      expect(semCortes.status).toBe(200);
      expect(semCortes.body.itens[1]).not.toHaveProperty('cortes');
      expect(noMotor()).toStrictEqual({ caminho: 'D:\\jornal-1.mp4', duracaoMs: 30 * MIN });
    });

    it('editar a armada: cortes que somam o episódio de um item futuro: 400 com o texto do problema', async () => {
      const { servico, grade } = await noAr();
      const antes = await guardada(servico);
      const res = await editar(servico, {
        ...grade,
        itens: [grade.itens[0], { ...grade.itens[1], cortes: { inicioMs: 20 * MIN, fimMs: 10 * MIN } }],
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual([
        '"Jornal": os cortes somam 30:00 e o vídeo "jornal-1.mp4" tem 30:00: não sobra nada para o ar',
      ]);
      expect(await guardada(servico)).toEqual(antes);
      expect(servico.playout.runtime.motor?.grade.itens[1]).toMatchObject({
        arquivo: { caminho: 'D:\\jornal-1.mp4', duracaoMs: 30 * MIN },
      });
    });

    it('editar a armada: item futuro que passaria a começar no passado dá 409', async () => {
      const { servico, grade } = await noAr();
      const res = await editar(servico, {
        ...grade,
        itens: [grade.itens[0], { ...grade.itens[1], inicio: { tipo: 'fixo', horario: '10:03' } }],
      });
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual(['"Jornal" começaria às 10h03, que já passou']);
    });

    it('editar a armada: os itens são conferidos antes de tudo (400), sem ffprobe nem vMix', async () => {
      const { servico, grade } = await noAr();
      const res = await editar(servico, {
        ...grade,
        itens: [{ ...grade.itens[1], inicio: { tipo: 'emSeguida' } }, live('l', 'L', '11:00', '12:00', 'X', null)],
      });
      expect(res.status).toBe(400);
      expect(res.body.message[0]).toContain('o primeiro item da grade precisa ter horário fixo');
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(vmixEstado).not.toHaveBeenCalled();
    });

    it('editar a armada: a conferência usa os fatos do motor (a live caiu e o Jornal já começou)', async () => {
      const servico = await subir(noSabado('09:50:00'));
      soltos = [arq('D:\\jornal-1.mp4'), arq('D:\\jornal-2.mp4')];
      const grade = await armada(servico, [
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', null),
        gravado('jornal', 'Jornal', null, arquivo('D:\\jornal-1.mp4')),
      ]);
      await servico.ciclo(t('09:50'));
      servico.rt.sinais.definir('KEY-SRT', true);
      await servico.playout.runtime.lerSinais(t('10:00'));
      await servico.ciclo(t('10:00'));
      // A live cai de vez às 10:20 e não volta: o Jornal entra antes do limite das 11:00.
      servico.rt.sinais.definir('KEY-SRT', false);
      await servico.playout.runtime.lerSinais(t('10:20'));
      await servico.ciclo(t('10:25'));
      servico.teste.relogio.avancar(40 * MIN);
      const trocar = jest.spyOn(servico.playout, 'trocarGrade');

      const res = await editar(servico, {
        ...grade,
        itens: [grade.itens[0], { ...grade.itens[1], origem: arquivo('D:\\jornal-2.mp4') }],
      });
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual(['"Jornal" já começou e não pode mudar']);
      // Recusada pela conferência do serviço, antes de chegar ao motor.
      expect(trocar).not.toHaveBeenCalled();
    });

    it('editar a armada: o motor recusa (EdicaoRecusada) e responde 409 com os mesmos textos, sem salvar', async () => {
      const { servico, grade } = await noAr();
      const antes = await guardada(servico);
      jest.spyOn(servico.playout, 'trocarGrade').mockImplementation(() => {
        throw new EdicaoRecusada([{ tipo: 'comecariaNoPassado', itemId: 'jornal', inicio: t('10:04') }]);
      });
      const res = await editar(servico, {
        ...grade,
        itens: [grade.itens[0], { ...grade.itens[1], origem: arquivo('D:\\jornal-2.mp4') }],
      });
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual(['"Jornal" começaria às 10h04, que já passou']);
      expect(await guardada(servico)).toEqual(antes);
    });

    it('editar a armada: outro erro do motor é 500 e nada é salvo', async () => {
      const { servico, grade } = await noAr();
      const antes = await guardada(servico);
      jest.spyOn(servico.playout, 'trocarGrade').mockImplementation(() => {
        throw new Error('nenhuma grade de 2026-12-12 em andamento');
      });
      const res = await editar(servico, {
        ...grade,
        itens: [grade.itens[0], { ...grade.itens[1], origem: arquivo('D:\\jornal-2.mp4') }],
      });
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ statusCode: 500, message: ['erro interno do serviço'] });
      expect(await guardada(servico)).toEqual(antes);
    });

    it('editar a armada: nome e horário novos mantêm o episódio, sem ir ao disco nem ao ffprobe', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4')];
      soltos = [arq('D:\\show.mp4')];
      const grade = await armada(servico, [
        gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal')),
        gravado('show', 'Show', null, arquivo('D:\\show.mp4')),
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', null),
      ]);
      // Um episódio mais novo chega depois de armar: o Jornal muda de nome e de horário, mas a origem é a mesma, e ele
      // segue com o episódio que foi armado (o episódio novo só entra pelo reescolher).
      pastas['D:\\Jornal'].push(arq('D:\\Jornal\\ep-2.mp4', RECENTE + 1));
      jest.clearAllMocks();

      const res = await editar(servico, {
        ...grade,
        itens: [
          { ...grade.itens[0], nome: 'Jornal da manhã', inicio: { tipo: 'fixo', horario: '07:00' } },
          { ...grade.itens[1], nome: 'Show da semana' },
          grade.itens[2],
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.itens[0]).toMatchObject({
        nome: 'Jornal da manhã',
        inicio: { tipo: 'fixo', horario: '07:00:00' },
        congelado: grade.itens[0].congelado,
      });
      expect(res.body.itens[1]).toMatchObject({ nome: 'Show da semana', congelado: grade.itens[1].congelado });
      expect(res.body.itens[2].congelado).toEqual(grade.itens[2].congelado);
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(arquivos.info).not.toHaveBeenCalled();
      expect(arquivos.listar).not.toHaveBeenCalled();
      expect(vmixEstado).not.toHaveBeenCalled();

      // Sem mudança nenhuma: o mesmo (só a versão sobe: foi uma gravação).
      jest.clearAllMocks();
      const igual = await editar(servico, res.body);
      expect(igual.status).toBe(200);
      expect(igual.body).toEqual({ ...res.body, versao: res.body.versao + 1 });
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(arquivos.info).not.toHaveBeenCalled();
      expect(arquivos.listar).not.toHaveBeenCalled();
      expect(vmixEstado).not.toHaveBeenCalled();
    });

    it('editar a armada: a live que só muda limite e nome fica com o input e a reserva, sem o vMix', async () => {
      const servico = await subir();
      soltos = [arq('D:\\reserva.mp4', RECENTE, 500)];
      const grade = await armada(servico, [
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', arquivo('D:\\reserva.mp4')),
      ]);
      jest.clearAllMocks();
      vmixEstado.mockRejectedValue(new Error('o vMix não responde'));

      const res = await editar(servico, {
        ...grade,
        itens: [{ ...grade.itens[0], nome: 'Missa de sábado', limite: '11:30' }],
      });
      expect(res.status).toBe(200);
      expect(res.body.itens[0]).toMatchObject({ nome: 'Missa de sábado', limite: '11:30:00' });
      expect(res.body.itens[0].congelado).toEqual(grade.itens[0].congelado);
      expect(res.body.itens[0].congelado).toMatchObject({
        inputKey: 'KEY-SRT',
        reserva: { caminho: 'D:\\reserva.mp4' },
      });
      expect(vmixEstado).not.toHaveBeenCalled();
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it('editar a armada: a pasta que muda congela de novo (disco e ffprobe)', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4')];
      pastas['D:\\Jornal 2'] = [arq('D:\\Jornal 2\\ep-9.mp4', RECENTE, 900)];
      const grade = await armada(servico, [gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal'))]);
      jest.clearAllMocks();

      const res = await editar(servico, { ...grade, itens: [{ ...grade.itens[0], origem: pasta('D:\\Jornal 2') }] });
      expect(res.status).toBe(200);
      expect(res.body.itens[0].congelado).toEqual({
        tipo: 'gravado',
        arquivo: { caminho: 'D:\\Jornal 2\\ep-9.mp4', modificadoEm: RECENTE, tamanho: 900, duracaoMs: 30 * MIN },
      });
      expect(arquivos.listar).toHaveBeenCalledWith('D:\\Jornal 2');
      expect(midia.duracaoMs.mock.calls).toEqual([['D:\\Jornal 2\\ep-9.mp4']]);
    });

    it('editar a armada que é desarmada por fora durante o ffprobe: 409, e o runtime volta ao banco', async () => {
      const servico = await subir(noSabado('09:45:00'));
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\outra.mp4')];
      const grade = await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      midia.duracaoMs.mockImplementationOnce(async () => {
        await servico.grades.update({ data: SABADO }, { armada: false, armadaEm: null });
        return 30 * MIN;
      });
      const res = await editar(servico, { ...grade, itens: [{ ...grade.itens[0], origem: arquivo('D:\\outra.mp4') }] });
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual(['a grade de sábado 12/12 não está armada']);
      expect(await guardada(servico)).toMatchObject({
        armada: false,
        itens: [{ origem: { caminho: 'D:\\abertura.mp4' } }],
      });
      // A edição foi para a memória do runtime antes de gravar; a gravação não mexeu em nada, e ela voltou ao banco.
      await servico.ciclo(t('09:50'));
      expect(servico.playout.dataEmAndamento).toBeNull();
    });

    it('desarmar pedido durante uma edição espera a edição terminar', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\outra.mp4')];
      const grade = await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      let desarmar!: Promise<{ status: number }>;
      midia.duracaoMs.mockImplementationOnce(async () => {
        desarmar = servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({}).then((r) => r);
        // Tempo para o desarmar chegar ao serviço e esperar a vez.
        await new Promise((resolve) => setTimeout(resolve, 20));
        return 30 * MIN;
      });
      const res = await editar(servico, { ...grade, itens: [{ ...grade.itens[0], origem: arquivo('D:\\outra.mp4') }] });
      expect(res.status).toBe(200);
      expect((await desarmar).status).toBe(200);
      expect(await guardada(servico)).toMatchObject({
        armada: false,
        itens: [{ origem: { caminho: 'D:\\outra.mp4' } }],
      });
      expect((await textosDosEventos(servico)).map((e) => e.split(':')[0])).toEqual(['armar', 'edicao', 'desarmar']);
    });

    it('editar a armada: a live que muda de input lê o vMix de novo', async () => {
      const servico = await subir();
      const grade = await armada(servico, [live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', null)]);
      jest.clearAllMocks();
      const res = await editar(servico, { ...grade, itens: [{ ...grade.itens[0], input: 'SRT Culto' }] });
      expect(res.status).toBe(200);
      expect(res.body.itens[0].congelado).toEqual({ tipo: 'live', inputKey: 'KEY-SRT2', reserva: null });
      expect(vmixEstado).toHaveBeenCalledTimes(1);
    });

    it('editar a armada: a live que muda de reserva congela de novo', async () => {
      const servico = await subir();
      soltos = [arq('D:\\reserva.mp4'), arq('D:\\reserva-2.mp4', RECENTE, 700)];
      duracoes = { 'D:\\reserva-2.mp4': 15 * MIN };
      const grade = await armada(servico, [
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', arquivo('D:\\reserva.mp4')),
      ]);
      jest.clearAllMocks();
      const res = await editar(servico, {
        ...grade,
        itens: [{ ...grade.itens[0], reserva: arquivo('D:\\reserva-2.mp4') }],
      });
      expect(res.status).toBe(200);
      expect(res.body.itens[0].congelado).toEqual({
        tipo: 'live',
        inputKey: 'KEY-SRT',
        reserva: { caminho: 'D:\\reserva-2.mp4', modificadoEm: RECENTE, tamanho: 700, duracaoMs: 15 * MIN },
      });
      expect(midia.duracaoMs.mock.calls).toEqual([['D:\\reserva-2.mp4']]);
      expect(vmixEstado).toHaveBeenCalledTimes(1);
    });
  });

  describe('a mudança gravada vale mesmo sem o evento dela', () => {
    /** O log do teste e um disco que enche só para o próximo evento: a grade grava, o evento não. */
    async function comDiscoCheio(agora = QUINTA): Promise<{ servico: Servico; linhas: string[] }> {
      const linhas: string[] = [];
      const log: Registrador = { info: (m) => linhas.push(`info: ${m}`), erro: (m) => linhas.push(`erro: ${m}`) };
      const servico = await subir(agora, log);
      return { servico, linhas };
    }
    const encherODisco = (servico: Servico) =>
      jest
        .spyOn(servico.teste.app.get(EventosService), 'registrar')
        .mockRejectedValueOnce(new Error('SQLITE_FULL: database or disk is full'));

    it('armar com o evento que não grava: 200, a grade armada no banco e no runtime, e uma linha no log', async () => {
      const { servico, linhas } = await comDiscoCheio();
      soltos = [arq('D:\\abertura.mp4')];
      await rascunho(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      encherODisco(servico);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ grade: { data: SABADO, armada: true }, conflitos: [] });
      expect((await guardada(servico)).armada).toBe(true);
      expect(await textosDosEventos(servico)).toEqual([]);
      expect(linhas).toEqual([
        `erro: Grade de ${SABADO}: a mudança (armar) foi gravada, mas o evento dela não ` +
          '(SQLITE_FULL: database or disk is full)',
      ]);

      // O runtime já tem a grade: o motor nasce dela no preparo.
      expect(servico.playout['gradesNoAr'].gradeEm(t('09:50'))?.data).toBe(SABADO);
      await servico.ciclo(t('09:50'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
    });

    it('editar a armada com o evento que não grava: 200, e a edição vale no banco e no runtime', async () => {
      const { servico, linhas } = await comDiscoCheio();
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\outra.mp4')];
      const grade = await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      encherODisco(servico);

      const res = await editar(servico, { ...grade, itens: [{ ...grade.itens[0], origem: arquivo('D:\\outra.mp4') }] });
      expect(res.status).toBe(200);
      expect(res.body.itens[0]).toMatchObject({ origem: { caminho: 'D:\\outra.mp4' } });
      expect(await guardada(servico)).toMatchObject({
        armada: true,
        itens: [{ origem: { caminho: 'D:\\outra.mp4' } }],
      });
      expect((await textosDosEventos(servico)).map((e) => e.split(':')[0])).toEqual(['armar']);
      expect(linhas).toEqual([
        `erro: Grade de ${SABADO}: a mudança (edicao) foi gravada, mas o evento dela não ` +
          '(SQLITE_FULL: database or disk is full)',
      ]);
      await servico.ciclo(t('09:50'));
      const item = servico.playout.runtime.motor?.grade.itens[0];
      expect(item?.tipo === 'gravado' ? item.arquivo.caminho : null).toBe('D:\\outra.mp4');
    });

    it('desarmar com o evento que não grava: 200, desarmada no banco e fora do runtime', async () => {
      const { servico, linhas } = await comDiscoCheio();
      soltos = [arq('D:\\abertura.mp4')];
      await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      encherODisco(servico);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({});
      expect(res.status).toBe(200);
      expect((await guardada(servico)).armada).toBe(false);
      expect(linhas).toHaveLength(1);
      await servico.ciclo(t('09:50'));
      expect(servico.playout.dataEmAndamento).toBeNull();
    });
  });

  describe('a grade armada que já terminou não se edita', () => {
    const TERMINOU = { statusCode: 409, message: ['a grade de sábado 12/12 já terminou e não pode mais ser editada'] };
    let pastaDoBanco: string;

    beforeEach(async () => {
      pastaDoBanco = await mkdtemp(join(tmpdir(), 'armar-'));
    });

    afterEach(async () => {
      // Os serviços abertos no arquivo fecham antes de a pasta sumir.
      for (const aberto of abertos.splice(0)) await aberto.fechar();
      await rm(pastaDoBanco, { recursive: true, force: true });
    });

    /**
     * A grade da revisão: a Abertura às 10:00 e o Jornal (da pasta) às 10:30, 30 min cada; termina às 11:00. O runtime
     * roda até `ate`.
     */
    async function rodada(ate: string, banco?: string): Promise<{ servico: Servico; grade: GradeSalva }> {
      const servico = await subir(noSabado('09:50:00'), undefined, banco);
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4')];
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\extra.mp4')];
      const grade = await armada(servico, [
        gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4')),
        gravado('jornal', 'Jornal', '10:30', pasta('D:\\Jornal')),
      ]);
      for (const hora of ['09:50', '10:00', '10:30', ate]) await servico.ciclo(t(hora));
      return { servico, grade };
    }

    /** A mesma grade, com o motor já encerrado (às 11:01). */
    async function terminada(banco?: string): Promise<{ servico: Servico; grade: GradeSalva }> {
      const rodou = await rodada('11:01', banco);
      expect(rodou.servico.playout.dataEmAndamento).toBeNull();
      return rodou;
    }

    /** O operador acrescenta um Extra às 15:00, horas depois do fim. */
    const comExtra = (grade: GradeSalva) => ({
      ...grade,
      itens: [...grade.itens, gravado('extra', 'Extra', '15:00', arquivo('D:\\extra.mp4'))],
    });

    it('editar ou reescolher depois que o motor encerrou: 409, e nada muda', async () => {
      const { servico, grade } = await terminada();
      servico.teste.relogio.agora = t('12:00');
      const antes = await guardada(servico);

      const res = await editar(servico, comExtra(grade));
      expect(res.status).toBe(409);
      expect(res.body).toEqual(TERMINOU);
      const reescolher = await servico.teste.http.post(`/api/grades/${SABADO}/itens/jornal/reescolher`).send({});
      expect(reescolher.status).toBe(409);
      expect(reescolher.body).toEqual(TERMINOU);

      expect(await guardada(servico)).toEqual(antes);
      expect((await textosDosEventos(servico)).map((e) => e.split(':')[0])).not.toContain('edicao');
    });

    it('depois de um reinício (nada encerrado na memória): 409 pelo relógio, e o motor não volta ao ar', async () => {
      const banco = join(pastaDoBanco, 'playout.sqlite');
      const { servico: primeiro, grade } = await terminada(banco);
      abertos.splice(abertos.indexOf(primeiro.teste), 1);
      await primeiro.teste.fechar();

      const segundo = await subir(noSabado('12:30:00'), undefined, banco);
      const antes = await guardada(segundo);
      const res = await editar(segundo, comExtra(grade));
      expect(res.status).toBe(409);
      expect(res.body).toEqual(TERMINOU);
      expect(await guardada(segundo)).toEqual(antes);

      // A grade segue a que terminou às 11:00: o motor que nascer às 12:30 já nasce encerrado, sem tocar no ar.
      await segundo.ciclo(t('12:30'));
      expect(segundo.playout.dataEmAndamento).toBeNull();
      expect(segundo.rt.vmix.chamadas.filter((c) => c.includes(' noAr '))).toEqual([]);
    });

    it('a data que o runtime encerrou: 409, mesmo com o relógio do serviço antes do fim', async () => {
      const { servico, grade } = await terminada();
      // O relógio da máquina voltou: pela linha do tempo o Jornal ainda estaria no ar, mas o motor da data já fechou.
      servico.teste.relogio.agora = t('10:45');
      const res = await editar(servico, comExtra(grade));
      expect(res.status).toBe(409);
      expect(res.body).toEqual(TERMINOU);
    });

    it('a grade no último item ainda se edita', async () => {
      const { servico, grade } = await rodada('10:59');
      servico.teste.relogio.agora = t('10:59');
      const res = await editar(servico, comExtra(grade));
      expect(res.status).toBe(200);
      expect(servico.playout.runtime.motor?.grade.itens.map((i) => i.id)).toEqual(['abertura', 'jornal', 'extra']);
    });
  });

  describe('desarmar e editar trocam a grade do runtime antes de gravar', () => {
    /** Prende a próxima gravação da grade no banco: `chegou` quando ela começa, e ela só segue com `soltar`. */
    function prenderGravacao(servico: Servico) {
      const atualizar = servico.grades.update.bind(servico.grades);
      let soltar!: () => void;
      const solta = new Promise<void>((resolve) => (soltar = resolve));
      presas.push(soltar);
      let avisar!: () => void;
      const chegou = new Promise<void>((resolve) => (avisar = resolve));
      jest
        .spyOn(servico.grades, 'update')
        .mockImplementationOnce(async (...args: Parameters<Repository<GradeEntidade>['update']>) => {
          avisar();
          await solta;
          return atualizar(...args);
        });
      return { chegou, soltar };
    }

    /** Abertura às 10:00 e o Jornal em seguida, armados; o serviço no sábado às 09:45, antes do preparo (09:50). */
    async function antesDoPreparo(log?: Registrador): Promise<{ servico: Servico; grade: GradeSalva }> {
      const servico = await subir(noSabado('09:45:00'), log);
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4', ANTES)];
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\jornal-2.mp4')];
      const grade = await armada(servico, [
        gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4')),
        gravado('jornal', 'Jornal', null, pasta('D:\\Jornal')),
      ]);
      return { servico, grade };
    }

    const comJornal2 = (grade: GradeSalva) => ({
      ...grade,
      itens: [grade.itens[0], { ...grade.itens[1], origem: arquivo('D:\\jornal-2.mp4') }],
    });
    const caminhoDoJornal = (servico: Servico) => {
      const item = servico.playout.runtime.motor?.grade.itens[1];
      return item?.tipo === 'gravado' ? item.arquivo.caminho : null;
    };

    it('desarmar: com a gravação presa, o ciclo do preparo já não cria o motor', async () => {
      const { servico } = await antesDoPreparo();
      const { chegou, soltar } = prenderGravacao(servico);
      const pedido = servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({}).then((r) => r);
      await chegou;
      await servico.ciclo(t('09:50'));
      expect(servico.playout.dataEmAndamento).toBeNull();
      soltar();
      expect((await pedido).status).toBe(200);
      expect(servico.rt.vmix.chamadas).toEqual([]);
    });

    it('editar: com a gravação presa, o motor que nasce no preparo já tem a grade nova', async () => {
      const { servico, grade } = await antesDoPreparo();
      const { chegou, soltar } = prenderGravacao(servico);
      const pedido = editar(servico, comJornal2(grade)).then((r) => r);
      await chegou;
      await servico.ciclo(t('09:50'));
      expect(caminhoDoJornal(servico)).toBe('D:\\jornal-2.mp4');
      soltar();
      expect((await pedido).status).toBe(200);
    });

    it('reescolher: com a gravação presa, o motor que nasce no preparo já tem o episódio novo', async () => {
      const { servico } = await antesDoPreparo();
      pastas['D:\\Jornal'].push(arq('D:\\Jornal\\ep-2.mp4'));
      const { chegou, soltar } = prenderGravacao(servico);
      const pedido = servico.teste.http.post(`/api/grades/${SABADO}/itens/jornal/reescolher`).send({}).then((r) => r);
      await chegou;
      await servico.ciclo(t('09:50'));
      expect(caminhoDoJornal(servico)).toBe('D:\\Jornal\\ep-2.mp4');
      soltar();
      expect((await pedido).status).toBe(200);
    });

    it('gravação que falha: 500, e o runtime volta ao que o banco tem', async () => {
      const { servico, grade } = await antesDoPreparo();
      jest.spyOn(servico.grades, 'update').mockRejectedValueOnce(new Error('disco cheio'));
      expect((await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({})).status).toBe(500);
      jest.spyOn(servico.grades, 'update').mockRejectedValueOnce(new Error('disco cheio'));
      expect((await editar(servico, comJornal2(grade))).status).toBe(500);

      expect(await guardada(servico)).toMatchObject({ armada: true, itens: [{}, { origem: { tipo: 'pasta' } }] });
      // A grade armada (a do banco) volta à memória: o motor nasce dela, com o episódio da pasta.
      await servico.ciclo(t('09:50'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      expect(caminhoDoJornal(servico)).toBe('D:\\Jornal\\ep-1.mp4');
    });

    it('editar no ar: o fato que o motor produz enquanto o runtime relê o banco fica na memória da data', async () => {
      const servico = await subir(noSabado('09:50:00'));
      soltos = [arq('D:\\jornal-1.mp4'), arq('D:\\jornal-2.mp4')];
      const grade = await armada(servico, [
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', null),
        gravado('jornal', 'Jornal', null, arquivo('D:\\jornal-1.mp4')),
      ]);
      await servico.ciclo(t('09:50'));
      servico.rt.sinais.definir('KEY-SRT', true);
      await servico.playout.runtime.lerSinais(t('10:00'));
      await servico.ciclo(t('10:00'));
      await servico.playout.esperarGravacoes();
      servico.teste.relogio.agora = t('10:10');

      // A Missa cai bem quando o recarregar da edição lê os fatos do banco; a gravação do fato da queda fica presa.
      const fatos = servico.teste.app.get<Repository<FatoSalvo>>(getRepositoryToken(FatoSalvo));
      const inserir = jest
        .spyOn(fatos, 'insert')
        .mockImplementation(() => new Promise((resolver) => presas.push(() => resolver(undefined as never))));
      const ler = fatos.find.bind(fatos);
      jest.spyOn(fatos, 'find').mockImplementationOnce(async (...args) => {
        servico.rt.sinais.definir('KEY-SRT', false);
        await servico.playout.runtime.lerSinais(t('10:10'));
        return ler(...args);
      });
      const queda = { tipo: 'sinal', input: 'KEY-SRT', presente: false, em: t('10:10') };

      const res = await editar(servico, comJornal2(grade));
      expect(res.status).toBe(200);
      expect(inserir).toHaveBeenCalledTimes(1);

      // Encerrada a grade, os fatos da data vêm da memória do runtime (o registro lê daí): a queda está lá.
      await servico.ciclo(t('13:00'));
      expect(servico.playout.dataEmAndamento).toBeNull();
      expect(await servico.playout.fatosDaData(SABADO)).toContainEqual(queda);
    });

    it('gravação que falha com a grade no ar: o motor fica com a edição, e o log diz isso', async () => {
      const linhas: string[] = [];
      const log: Registrador = { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) };
      const { servico, grade } = await antesDoPreparo(log);
      await servico.ciclo(t('09:50'));
      jest.spyOn(servico.grades, 'update').mockRejectedValueOnce(new Error('disco cheio'));
      expect((await editar(servico, comJornal2(grade))).status).toBe(500);
      expect(caminhoDoJornal(servico)).toBe('D:\\jornal-2.mp4');
      expect(linhas).toContain(
        `Grade de ${SABADO}: a mudança não foi gravada no banco, mas a grade em andamento já está com ela (até o ` +
          'serviço reiniciar)',
      );
    });
  });

  describe('POST /api/grades/:data/itens/:id/reescolher', () => {
    it('reescolher pega o episódio mais novo da pasta', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4', ANTES)];
      pastas['D:\\Reprise'] = [arq('D:\\Reprise\\r-1.mp4', ANTES)];
      const grade = await armada(servico, [
        gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal')),
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', pasta('D:\\Reprise')),
      ]);
      pastas['D:\\Jornal'].push(arq('D:\\Jornal\\ep-2.mp4', RECENTE, 9999));
      pastas['D:\\Reprise'].push(arq('D:\\Reprise\\r-2.mp4', RECENTE, 8888));
      duracoes = { 'D:\\Jornal\\ep-2.mp4': 28 * MIN, 'D:\\Reprise\\r-2.mp4': 40 * MIN };
      jest.clearAllMocks();
      servico.teste.relogio.avancar(2 * MIN);

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/itens/jornal/reescolher`).send({});
      expect(res.status).toBe(200);
      expect(res.body.itens[0].congelado).toEqual({
        tipo: 'gravado',
        arquivo: { caminho: 'D:\\Jornal\\ep-2.mp4', modificadoEm: RECENTE, tamanho: 9999, duracaoMs: 28 * MIN },
      });
      expect(res.body.itens[1]).toEqual(grade.itens[1]);
      expect((await servico.teste.http.get(`/api/grades/${SABADO}`)).body.grade).toEqual(res.body);
      expect((await textosDosEventos(servico)).at(-1)).toBe('edicao: 12h02 — grade de 12/12 editada');

      // A live: só a reserva da pasta muda; a key do input fica, sem ler o vMix.
      const daLive = await servico.teste.http.post(`/api/grades/${SABADO}/itens/missa/reescolher`).send({});
      expect(daLive.status).toBe(200);
      expect(daLive.body.itens[1].congelado).toEqual({
        tipo: 'live',
        inputKey: 'KEY-SRT',
        reserva: { caminho: 'D:\\Reprise\\r-2.mp4', modificadoEm: RECENTE, tamanho: 8888, duracaoMs: 40 * MIN },
      });
      expect(vmixEstado).not.toHaveBeenCalled();
    });

    it('reescolher a Rede Minas: 400, ela não vem de uma pasta', async () => {
      const servico = await subir();
      soltos = [arq('D:\\a.mp4'), arq('D:\\b.mp4')];
      await armada(servico, [
        gravado('A', 'A', '08:00', arquivo('D:\\a.mp4')),
        redeMinas('R', '09:00'),
        gravado('B', 'B', '14:00', arquivo('D:\\b.mp4')),
      ]);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/itens/R/reescolher`).send({});
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ statusCode: 400, message: ['o item não vem de uma pasta'] });
    });

    it('reescolher um episódio mais curto que os cortes: 400 com o texto do problema, e fica o de antes', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4', ANTES)];
      const cortes = { inicioMs: 20 * MIN, fimMs: 5 * MIN };
      await armada(servico, [{ ...gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal')), cortes }]);
      const antes = await guardada(servico);
      pastas['D:\\Jornal'].push(arq('D:\\Jornal\\ep-2.mp4', RECENTE));
      duracoes = { 'D:\\Jornal\\ep-2.mp4': 20 * MIN };

      const res = await servico.teste.http.post(`/api/grades/${SABADO}/itens/jornal/reescolher`).send({});
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual([
        '"Jornal": os cortes somam 25:00 e o vídeo "ep-2.mp4" tem 20:00: não sobra nada para o ar',
      ]);
      expect(await guardada(servico)).toEqual(antes);
    });

    it('reescolher: item sem pasta 400; item que não existe 404; grade não armada 409; pasta vazia 422', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4')];
      soltos = [arq('D:\\show.mp4')];
      await armada(servico, [
        gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal')),
        gravado('show', 'Show', null, arquivo('D:\\show.mp4')),
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', arquivo('D:\\show.mp4')),
      ]);
      const reescolher = (id: string) =>
        servico.teste.http.post(`/api/grades/${SABADO}/itens/${id}/reescolher`).send({});

      for (const id of ['show', 'missa']) {
        const res = await reescolher(id);
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ statusCode: 400, message: ['o item não vem de uma pasta'] });
      }
      const semItem = await reescolher('nada');
      expect(semItem.status).toBe(404);
      expect(semItem.body).toEqual({ statusCode: 404, message: ['a grade de sábado 12/12 não tem o item "nada"'] });

      pastas['D:\\Jornal'] = [];
      const vazia = await reescolher('jornal');
      expect(vazia.status).toBe(422);
      expect(vazia.body.message).toEqual(['"Jornal": a pasta "D:\\Jornal" não tem nenhum vídeo']);

      expect((await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({})).status).toBe(200);
      const desarmada = await reescolher('jornal');
      expect(desarmada.status).toBe(409);
      expect(desarmada.body.message).toEqual(['a grade de sábado 12/12 não está armada']);
    });
  });

  describe('versão contra edição atropelada na grade armada', () => {
    const OUTRA = 'outra pessoa mudou a grade de sábado 12/12; recarregue a tela e refaça a mudança';
    const comVersao = (servico: Servico, grade: { itens: object[]; gravacoes: object[] }, versao: number) =>
      servico.teste.http
        .put(`/api/grades/${SABADO}`)
        .send({ itens: grade.itens, gravacoes: grade.gravacoes, versao });

    it('grade armada: PUT com versão velha 409, sem tocar no runtime', async () => {
      const servico = await subir(noSabado('09:50:00'));
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\jornal-1.mp4'), arq('D:\\jornal-2.mp4'), arq('D:\\jornal-3.mp4')];
      const grade = await armada(servico, [
        gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4')),
        gravado('jornal', 'Jornal', null, arquivo('D:\\jornal-1.mp4')),
      ]);
      await servico.ciclo(t('09:50'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      const v = grade.versao;

      const primeira = await comVersao(
        servico,
        { ...grade, itens: [grade.itens[0], { ...grade.itens[1], origem: arquivo('D:\\jornal-2.mp4') }] },
        v,
      );
      expect(primeira.status).toBe(200);
      expect(primeira.body.versao).toBeGreaterThan(v);
      const depoisDaPrimeira = await guardada(servico);

      jest.clearAllMocks();
      const aplicar = jest.spyOn(servico.playout, 'aplicar');
      const segunda = await comVersao(
        servico,
        { ...grade, itens: [grade.itens[0], { ...grade.itens[1], origem: arquivo('D:\\jornal-3.mp4') }] },
        v,
      );
      expect(segunda.status).toBe(409);
      expect(segunda.body).toEqual({ statusCode: 409, message: [OUTRA] });
      // Recusada antes de congelar e de aplicar: nem o ffprobe, nem o runtime, nem o banco.
      expect(aplicar).not.toHaveBeenCalled();
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(await guardada(servico)).toEqual(depoisDaPrimeira);
      expect(servico.playout.runtime.motor?.grade.itens[1]).toMatchObject({
        id: 'jornal',
        arquivo: { caminho: 'D:\\jornal-2.mp4' },
      });
      expect((await textosDosEventos(servico)).map((e) => e.split(':')[0])).toEqual(['armar', 'edicao']);

      // Com a versão nova (a da primeira edição), a mudança passa.
      const terceira = await comVersao(
        servico,
        { ...grade, itens: [grade.itens[0], { ...grade.itens[1], origem: arquivo('D:\\jornal-3.mp4') }] },
        primeira.body.versao,
      );
      expect(terceira.status).toBe(200);
      expect(servico.playout.runtime.motor?.grade.itens[1]).toMatchObject({ arquivo: { caminho: 'D:\\jornal-3.mp4' } });
    });

    it('a versão do rascunho que outra pessoa armou não serve para editar a armada: 409', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\outra.mp4')];
      const doRascunho = await rascunho(servico, [
        gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4')),
      ]);
      expect((await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({})).status).toBe(200);
      const antes = await guardada(servico);
      const res = await comVersao(
        servico,
        { ...doRascunho, itens: [{ ...doRascunho.itens[0], origem: arquivo('D:\\outra.mp4') }] },
        doRascunho.versao,
      );
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual([OUTRA]);
      expect(await guardada(servico)).toEqual(antes);
    });

    it('a versão da armada que outra pessoa desarmou não serve para editar o rascunho: 409', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4'), arq('D:\\outra.mp4')];
      const grade = await armada(servico, [gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4'))]);
      expect((await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({})).status).toBe(200);
      const antes = await guardada(servico);
      const res = await comVersao(
        servico,
        { ...grade, itens: [{ ...grade.itens[0], origem: arquivo('D:\\outra.mp4') }] },
        grade.versao,
      );
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual([OUTRA]);
      expect(await guardada(servico)).toEqual(antes);
    });

    it('armar, editar, reescolher e desarmar mudam a versão (com o relógio parado também)', async () => {
      const servico = await subir();
      pastas['D:\\Jornal'] = [arq('D:\\Jornal\\ep-1.mp4', ANTES)];
      const doRascunho = await rascunho(servico, [gravado('jornal', 'Jornal', '06:00', pasta('D:\\Jornal'))]);
      const versoes = [doRascunho.versao];

      const armar = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      versoes.push(armar.body.grade.versao);
      const editada = await comVersao(
        servico,
        { ...armar.body.grade, itens: [{ ...armar.body.grade.itens[0], nome: 'Jornal da manhã' }] },
        armar.body.grade.versao,
      );
      expect(editada.status).toBe(200);
      versoes.push(editada.body.versao);
      pastas['D:\\Jornal'].push(arq('D:\\Jornal\\ep-2.mp4', RECENTE));
      const reescolhida = await servico.teste.http.post(`/api/grades/${SABADO}/itens/jornal/reescolher`).send({});
      expect(reescolhida.status).toBe(200);
      versoes.push(reescolhida.body.versao);
      const desarmada = await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({});
      expect(desarmada.status).toBe(200);
      versoes.push(desarmada.body.versao);

      const gerada = Date.parse(QUINTA);
      expect(versoes).toEqual([gerada, gerada + 1, gerada + 2, gerada + 3, gerada + 4]);
      expect((await guardada(servico)).atualizadoEm).toBe(gerada + 4);
      expect((await servico.teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao).toBe(gerada + 4);
    });

    it('armado de novo depois de um relógio que voltou: a versão ainda sobe', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4')];
      const doRascunho = await rascunho(servico, [
        gravado('abertura', 'Abertura', '10:00', arquivo('D:\\abertura.mp4')),
      ]);
      servico.teste.relogio.avancar(-5 * MIN);
      const res = await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({});
      expect(res.status).toBe(200);
      expect(res.body.grade.versao).toBe(doRascunho.versao + 1);
      expect(res.body.grade.armadaEm).toBe(Date.parse(QUINTA) - 5 * MIN);
    });
  });

  describe('a prévia da grade armada e o episódio mais novo', () => {
    const previaDoSabado = async (servico: Servico) =>
      (await servico.teste.http.get(`/api/grades/${SABADO}`)).body.previa;

    it('armada: a prévia da Rede Minas não tem arquivo nem reserva, e ela não vai ao disco', async () => {
      const servico = await subir();
      pastas['D:\\P\\A'] = [arq('D:\\P\\A\\ep1.mp4', ANTES)];
      soltos = [arq('D:\\b.mp4')];
      await armada(servico, [
        gravado('a', 'A', '08:00', pasta('D:\\P\\A')),
        redeMinas('r', '09:00'),
        gravado('b', 'B', '14:00', arquivo('D:\\b.mp4')),
      ]);
      jest.clearAllMocks();
      const previa = await previaDoSabado(servico);
      expect(previa.map((p: Previa) => p.itemId)).toEqual(['a', 'r', 'b']);
      expect(previa[1]).toEqual({ itemId: 'r', arquivo: null, antigo: false, erro: null, maisNovo: null, reserva: null });
      // Só a pasta do gravado de pasta é olhada (o mais novo); o da Rede Minas não tem o que olhar.
      expect(arquivos.listar).toHaveBeenCalledTimes(1);
    });

    it('armada: a prévia mostra o episódio mais novo da pasta', async () => {
      const servico = await subir();
      pastas['D:\\P\\A'] = [arq('D:\\P\\A\\ep1.mp4', ANTES)];
      pastas['D:\\P\\R'] = [arq('D:\\P\\R\\r1.mp4', ANTES)];
      await armada(servico, [
        gravado('a', 'A', '06:00', pasta('D:\\P\\A')),
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', pasta('D:\\P\\R')),
      ]);
      expect((await previaDoSabado(servico)).map((p: Previa) => [p.maisNovo, p.reserva?.maisNovo ?? null])).toEqual([
        [null, null],
        [null, null],
      ]);

      pastas['D:\\P\\A'].push(arq('D:\\P\\A\\ep2.mp4', RECENTE, 2222));
      pastas['D:\\P\\R'].push(arq('D:\\P\\R\\r2.mp4', RECENTE, 3333));
      jest.clearAllMocks();
      const previa = await previaDoSabado(servico);
      expect(previa[0].maisNovo).toMatchObject({ caminho: 'D:\\P\\A\\ep2.mp4' });
      expect(previa[0].maisNovo).toEqual({ caminho: 'D:\\P\\A\\ep2.mp4', modificadoEm: RECENTE, tamanho: 2222 });
      // O arquivo da prévia continua o congelado: o mais novo só entra pelo reescolher.
      expect(previa[0].arquivo).toMatchObject({ caminho: 'D:\\P\\A\\ep1.mp4' });
      expect(previa[1].maisNovo).toBeNull();
      expect(previa[1].reserva).toMatchObject({
        arquivo: { caminho: 'D:\\P\\R\\r1.mp4' },
        maisNovo: { caminho: 'D:\\P\\R\\r2.mp4', modificadoEm: RECENTE, tamanho: 3333 },
      });
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(vmixEstado).not.toHaveBeenCalled();
    });

    it('o mesmo caminho com outra data ou outro tamanho (o arquivo foi trocado) também é mais novo', async () => {
      const servico = await subir();
      pastas['D:\\P\\A'] = [arq('D:\\P\\A\\ep1.mp4', ANTES, 100)];
      await armada(servico, [gravado('a', 'A', '06:00', pasta('D:\\P\\A'))]);
      pastas['D:\\P\\A'][0] = arq('D:\\P\\A\\ep1.mp4', ANTES, 200);
      expect((await previaDoSabado(servico))[0].maisNovo).toEqual(arq('D:\\P\\A\\ep1.mp4', ANTES, 200));
      pastas['D:\\P\\A'][0] = arq('D:\\P\\A\\ep1.mp4', RECENTE, 100);
      expect((await previaDoSabado(servico))[0].maisNovo).toEqual(arq('D:\\P\\A\\ep1.mp4', RECENTE, 100));
    });

    it('depois de reescolher, maisNovo some', async () => {
      const servico = await subir();
      pastas['D:\\P\\A'] = [arq('D:\\P\\A\\ep1.mp4', ANTES)];
      await armada(servico, [gravado('a', 'A', '06:00', pasta('D:\\P\\A'))]);
      pastas['D:\\P\\A'].push(arq('D:\\P\\A\\ep2.mp4', RECENTE));
      expect((await previaDoSabado(servico))[0].maisNovo).toMatchObject({ caminho: 'D:\\P\\A\\ep2.mp4' });

      expect((await servico.teste.http.post(`/api/grades/${SABADO}/itens/a/reescolher`).send({})).status).toBe(200);
      const [depois] = await previaDoSabado(servico);
      expect(depois.arquivo).toMatchObject({ caminho: 'D:\\P\\A\\ep2.mp4' });
      expect(depois.maisNovo).toBeNull();
    });

    it('armada: a pasta que não abre agora dá maisNovo null, e a prévia segue a do congelado', async () => {
      const servico = await subir();
      pastas['D:\\P\\A'] = [arq('D:\\P\\A\\ep1.mp4')];
      pastas['D:\\P\\B'] = [arq('D:\\P\\B\\b1.mp4')];
      await armada(servico, [
        gravado('a', 'A', '06:00', pasta('D:\\P\\A')),
        gravado('b', 'B', null, pasta('D:\\P\\B')),
      ]);
      delete pastas['D:\\P\\A']; // a pasta sumiu
      pastas['D:\\P\\B'].splice(0); // a pasta ficou sem vídeo
      const previa = await previaDoSabado(servico);
      expect(previa[0]).toMatchObject({ arquivo: { caminho: 'D:\\P\\A\\ep1.mp4' }, erro: null, maisNovo: null });
      expect(previa[1]).toMatchObject({ arquivo: { caminho: 'D:\\P\\B\\b1.mp4' }, erro: null, maisNovo: null });
    });

    it('armada: origem "arquivo" não é lida (o arquivo fixo não tem mais novo)', async () => {
      const servico = await subir();
      soltos = [arq('D:\\abertura.mp4')];
      await armada(servico, [gravado('abertura', 'Abertura', '06:00', arquivo('D:\\abertura.mp4'))]);
      jest.clearAllMocks();
      expect((await previaDoSabado(servico))[0].maisNovo).toBeNull();
      expect(arquivos.info).not.toHaveBeenCalled();
      expect(arquivos.listar).not.toHaveBeenCalled();
    });

    it('não armada: maisNovo sempre null', async () => {
      const servico = await subir();
      pastas['D:\\P\\A'] = [arq('D:\\P\\A\\ep1.mp4', ANTES)];
      pastas['D:\\P\\R'] = [arq('D:\\P\\R\\r1.mp4', ANTES)];
      await rascunho(servico, [
        gravado('a', 'A', '06:00', pasta('D:\\P\\A')),
        live('missa', 'Missa', '10:00', '11:00', 'SRT Missa', pasta('D:\\P\\R')),
      ]);
      pastas['D:\\P\\A'].push(arq('D:\\P\\A\\ep2.mp4', RECENTE));
      pastas['D:\\P\\R'].push(arq('D:\\P\\R\\r2.mp4', RECENTE));
      const previa = await previaDoSabado(servico);
      // O rascunho já mostra o mais novo como o arquivo que entraria; não há congelado para comparar.
      expect(previa[0]).toMatchObject({ arquivo: { caminho: 'D:\\P\\A\\ep2.mp4' }, maisNovo: null });
      expect(previa[1]).toMatchObject({
        maisNovo: null,
        reserva: { arquivo: { caminho: 'D:\\P\\R\\r2.mp4' }, maisNovo: null },
      });

      // Desarmada também: de volta ao rascunho, sem mais novo.
      expect((await servico.teste.http.post(`/api/grades/${SABADO}/armar`).send({})).status).toBe(200);
      expect((await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({})).status).toBe(200);
      pastas['D:\\P\\A'].push(arq('D:\\P\\A\\ep3.mp4', RECENTE + 1));
      expect((await previaDoSabado(servico))[0]).toMatchObject({
        arquivo: { caminho: 'D:\\P\\A\\ep3.mp4' },
        maisNovo: null,
      });
    });
  });

  describe('GET /api/vmix/inputs', () => {
    it('GET /api/vmix/inputs: lista sem os PO·; vMix fora dá 422', async () => {
      const servico = await subir();
      const res = await servico.teste.http.get('/api/vmix/inputs');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        { numero: 1, key: 'KEY-RM', titulo: 'Rede Minas', tipo: 'Capture' },
        { numero: 2, key: 'KEY-CONT', titulo: 'Contingência', tipo: 'VideoList' },
        { numero: 4, key: 'KEY-SRT', titulo: 'SRT Missa', tipo: 'SRT' },
        { numero: 5, key: 'KEY-SRT2', titulo: 'SRT Culto', tipo: 'SRT' },
      ]);

      vmixEstado.mockRejectedValue(new Error('vMix estado: ECONNREFUSED (connect ECONNREFUSED 127.0.0.1:8088)'));
      const fora = await servico.teste.http.get('/api/vmix/inputs');
      expect(fora.status).toBe(422);
      expect(fora.body).toEqual({
        statusCode: 422,
        message: ['vMix não respondeu (vMix estado: ECONNREFUSED (connect ECONNREFUSED 127.0.0.1:8088))'],
      });
    });
  });
});
