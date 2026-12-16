import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InfoArquivo, SistemaDeArquivos } from '../midia/arquivos';
import { LeitorDeMidia } from '../midia/leitor-de-midia';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { GradeEntidade } from './grade.entity';
import { GradesService } from './grades.service';
import { gerarGrade, ItemDia, ModeloDoDia } from './tipos';

const jornal = (extra: object = {}) => ({
  nome: 'Jornal',
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario: '06:00' },
  origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
  ...extra,
});

const missa = (extra: object = {}) => ({
  nome: 'Missa',
  tipo: 'live',
  inicio: { tipo: 'fixo', horario: '10:00' },
  transicao: { tipo: 'fade', duracaoMs: 1000 },
  gravar: true,
  input: 'SRT-1',
  limite: '11:30',
  reserva: { tipo: 'arquivo', caminho: 'D:\\reserva.mp4' },
  ...extra,
});

const GRAVACOES = [
  { horario: '09:55', comando: 'iniciar' },
  { horario: '11:30', comando: 'parar' },
];

const arq = (caminho: string, modificadoEm: string, tamanho = 1000): InfoArquivo => ({
  caminho,
  modificadoEm: Date.parse(modificadoEm),
  tamanho,
});

const SABADO = '2026-12-12';
const ANTIGO = '2026-12-02T10:00:00-03:00'; // 10 dias antes da meia-noite do sábado
const RECENTE = '2026-12-10T10:00:00-03:00';

describe('grades (a grade de cada data)', () => {
  let teste: AppDeTeste;
  let repositorio: Repository<GradeEntidade>;
  /** O disco falso: as pastas por caminho, e os arquivos soltos que `info` conhece. */
  let pastas: Record<string, InfoArquivo[]>;
  let soltos: InfoArquivo[];
  const arquivos: SistemaDeArquivos = {
    info: jest.fn(async (caminho: string) => {
      const achado = soltos.find((a) => a.caminho === caminho);
      if (!achado) throw new Error(`o arquivo "${caminho}" não existe`);
      return achado;
    }),
    listar: jest.fn(async (pasta: string) => {
      const lista = pastas[pasta];
      if (!lista) throw new Error(`a pasta "${pasta}" não existe`);
      return lista;
    }),
    espacoLivre: jest.fn(async () => 0),
  };
  /** A prévia nunca roda o ffprobe: se rodar, o teste que a chamou falha. */
  const midia: LeitorDeMidia = { duracaoMs: jest.fn(async () => 60_000) };

  beforeEach(async () => {
    jest.clearAllMocks();
    pastas = {};
    soltos = [];
    teste = await criarAppDeTeste({ dependencias: { arquivos, midia } });
    repositorio = teste.app.get<Repository<GradeEntidade>>(getRepositoryToken(GradeEntidade));
  });

  afterEach(async () => {
    await teste.fechar();
  });

  const linhas = (res: { body: { message: string[] } }): string => res.body.message.join('\n');

  /** Grava o modelo do sábado e devolve o que o serviço guardou (com os ids). */
  async function modeloDoSabado(itens: object[] = [jornal({ id: 'jornal' }), missa({ id: 'missa' })]) {
    const res = await teste.http.put('/api/modelos/6').send({ itens, gravacoes: GRAVACOES });
    expect(res.status).toBe(200);
    return res.body as { itens: ItemDia[]; gravacoes: unknown[] };
  }

  /** Uma grade já armada, gravada direto no banco (armar é de outra rota). */
  async function gravarArmada(data: string, itens: ItemDia[]): Promise<void> {
    await repositorio.save({ data, armada: true, armadaEm: 1_700_000_000_000, itens, gravacoes: [], atualizadoEm: 1 });
  }

  const jornalCongelado = (extra: Partial<ItemDia> = {}): ItemDia =>
    ({
      id: 'jornal',
      nome: 'Jornal',
      tipo: 'gravado',
      inicio: { tipo: 'fixo', horario: '06:00:00' },
      transicao: { tipo: 'corte' },
      gravar: false,
      gcs: [],
      origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
      congelado: {
        tipo: 'gravado',
        arquivo: {
          caminho: 'D:\\Programas\\Jornal\\ep-10.mp4',
          modificadoEm: Date.parse(ANTIGO),
          tamanho: 777,
          duracaoMs: 1_800_000,
        },
      },
      ...extra,
    }) as ItemDia;

  describe('POST /api/grades/:data/gerar', () => {
    it('gerar copia o modelo do dia da semana', async () => {
      const modelo = await modeloDoSabado();
      expect(modelo.itens).toHaveLength(2);

      const res = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: SABADO,
        armada: false,
        armadaEm: null,
        itens: modelo.itens.map((item) => ({ ...item, congelado: null })), // os mesmos ids
        gravacoes: modelo.gravacoes,
        trechos: [],
        versao: Date.parse('2026-12-10T12:00:00-03:00'),
      });

      const get = await teste.http.get(`/api/grades/${SABADO}`);
      expect(get.status).toBe(200);
      expect(get.body.grade).toEqual(res.body);
    });

    it('gerar não muda o modelo, e uma edição do modelo depois não muda a grade', async () => {
      const modelo = await modeloDoSabado();
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      await teste.http.put('/api/modelos/6').send({ itens: [jornal({ id: 'outro', nome: 'Outro' })] });
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade.itens.map((i: ItemDia) => i.id)).toEqual(
        modelo.itens.map((i) => i.id),
      );
    });

    it('o dia da semana vem da data: o mesmo modelo serve a todo sábado, e domingo é outro modelo', async () => {
      await modeloDoSabado([jornal({ id: 'sab' })]);
      expect((await teste.http.post('/api/grades/2026-12-19/gerar').send({})).body.itens[0].id).toBe('sab');
      expect((await teste.http.post('/api/grades/2027-01-02/gerar').send({})).body.itens[0].id).toBe('sab');
      const domingo = await teste.http.post('/api/grades/2026-12-13/gerar').send({});
      expect(domingo.status).toBe(404);
    });

    it('gerar sem modelo: 404', async () => {
      const res = await teste.http.post('/api/grades/2026-12-13/gerar').send({});
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ statusCode: 404, message: ['não há modelo para domingo'] });
      expect(await repositorio.count()).toBe(0);
    });

    it('gerar de novo: 409; com substituir, troca', async () => {
      await modeloDoSabado();
      const primeira = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      expect(primeira.status).toBe(200);

      await modeloDoSabado([jornal({ id: 'novo', nome: 'Novo' })]);
      const sem = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      expect(sem.status).toBe(409);
      expect(sem.body).toEqual({
        statusCode: 409,
        message: ['já existe grade de sábado 12/12: mande substituir para trocar'],
      });
      const semFalso = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({ substituir: false });
      expect(semFalso.status).toBe(409);
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade).toEqual(primeira.body); // nada mudou

      const com = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({ substituir: true });
      expect(com.status).toBe(200);
      expect(com.body.itens.map((i: ItemDia) => i.id)).toEqual(['novo']);
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade).toEqual(com.body);
      expect(await repositorio.count()).toBe(1);
    });

    it('substituir também volta a copiar o modelo sobre um rascunho editado', async () => {
      await modeloDoSabado([jornal({ id: 'a' })]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [jornal({ id: 'editado' })] });
      const res = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({ substituir: true });
      expect(res.body.itens.map((i: ItemDia) => i.id)).toEqual(['a']);
    });

    it('grade armada: 409, mesmo com substituir, e a grade fica como está', async () => {
      await modeloDoSabado();
      await gravarArmada(SABADO, [jornalCongelado()]);
      for (const corpo of [{}, { substituir: true }]) {
        const res = await teste.http.post(`/api/grades/${SABADO}/gerar`).send(corpo);
        expect(res.status).toBe(409);
        expect(res.body).toEqual({
          statusCode: 409,
          message: ['a grade de sábado 12/12 está armada: desarme para gerar de novo'],
        });
      }
      expect((await repositorio.findOneByOrFail({ data: SABADO })).armada).toBe(true);
    });

    it('guarda a hora do serviço em atualizadoEm', async () => {
      await modeloDoSabado();
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      expect((await repositorio.findOneByOrFail({ data: SABADO })).atualizadoEm).toBe(
        Date.parse('2026-12-10T12:00:00-03:00'),
      );
    });

    it.each([
      ['sem corpo', undefined],
      ['corpo vazio', {}],
      ['substituir false', { substituir: false }],
    ])('%s: gera (o corpo é opcional)', async (_nome, corpo) => {
      await modeloDoSabado();
      const pedido = teste.http.post(`/api/grades/${SABADO}/gerar`).set('Content-Type', 'application/json');
      const res = await (corpo === undefined ? pedido : pedido.send(corpo));
      expect(res.status).toBe(200);
    });

    it.each([
      ['texto', { substituir: 'sim' }, 'substituir: deve ser true ou false, não "sim"'],
      ['número', { substituir: 1 }, 'substituir: deve ser true ou false, não 1'],
      ['null', { substituir: null }, 'substituir: deve ser true ou false, não null'],
    ])('substituir %s: 400 com o caminho', async (_nome, corpo, linha) => {
      await modeloDoSabado();
      const res = await teste.http.post(`/api/grades/${SABADO}/gerar`).send(corpo);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ statusCode: 400, message: [linha] });
      expect(await repositorio.count()).toBe(0);
    });

    it('campo desconhecido no corpo: 400', async () => {
      const res = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({ substitui: true });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual([expect.stringMatching(/^substitui: campo desconhecido/)]);
    });

    it('corpo que não é objeto: 400', async () => {
      const res = await teste.http.post(`/api/grades/${SABADO}/gerar`).send([true]);
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual([expect.stringMatching(/^substituir: /)]);
    });
  });

  describe('GET /api/grades/:data', () => {
    it('sem grade: 404', async () => {
      const res = await teste.http.get(`/api/grades/${SABADO}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ statusCode: 404, message: ['não há grade de sábado 12/12'] });
    });

    it('os trechos vêm do banco; a linha gravada antes da coluna (nula) vale como lista vazia', async () => {
      await gravarArmada('2026-12-11', [jornalCongelado()]);
      expect((await teste.http.get('/api/grades/2026-12-11')).body.grade.trechos).toEqual([]);

      const trechos = [{ primeiroItemId: 'jornal', abertoEm: 1_700_000_000_000 }];
      await repositorio.save({
        data: SABADO,
        armada: true,
        armadaEm: 1_700_000_000_000,
        itens: [jornalCongelado()],
        gravacoes: [],
        trechos,
        atualizadoEm: 1,
      });
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade.trechos).toEqual(trechos);
    });

    it('devolve a grade e a prévia, na ordem dos itens', async () => {
      pastas['D:\\Programas\\Jornal'] = [arq('D:\\Programas\\Jornal\\ep-10.mp4', RECENTE, 321)];
      soltos = [arq('D:\\reserva.mp4', RECENTE, 654)];
      await modeloDoSabado();
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});

      const res = await teste.http.get(`/api/grades/${SABADO}`);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(['continuacao', 'excecoes', 'grade', 'previa']);
      expect(res.body.continuacao).toEqual({ pode: false, motivo: 'a grade de sábado 12/12 não está armada' });
      expect(Object.keys(res.body.grade).sort()).toEqual([
        'armada',
        'armadaEm',
        'data',
        'gravacoes',
        'itens',
        'trechos',
        'versao',
      ]);
      expect(res.body.previa).toEqual([
        {
          itemId: 'jornal',
          arquivo: { caminho: 'D:\\Programas\\Jornal\\ep-10.mp4', modificadoEm: Date.parse(RECENTE), tamanho: 321 },
          antigo: false,
          erro: null,
          maisNovo: null,
          reserva: null,
        },
        {
          itemId: 'missa',
          arquivo: null,
          antigo: false,
          erro: null,
          maisNovo: null,
          reserva: {
            arquivo: { caminho: 'D:\\reserva.mp4', modificadoEm: Date.parse(RECENTE), tamanho: 654 },
            antigo: false,
            erro: null,
            maisNovo: null,
          },
        },
      ]);
    });

    it('prévia: episódio mais recente da pasta, marcado como antigo', async () => {
      pastas['D:\\Programas\\Jornal'] = [
        arq('D:\\Programas\\Jornal\\ep-08.mp4', '2026-11-20T10:00:00-03:00'),
        arq('D:\\Programas\\Jornal\\ep-09.mp4', ANTIGO),
        arq('D:\\Programas\\Jornal\\ep-07.mp4', '2026-11-10T10:00:00-03:00'),
      ];
      await modeloDoSabado([jornal({ id: 'jornal' })]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});

      const res = await teste.http.get(`/api/grades/${SABADO}`);
      expect(res.status).toBe(200);
      expect(res.body.previa).toEqual([
        {
          itemId: 'jornal',
          arquivo: { caminho: 'D:\\Programas\\Jornal\\ep-09.mp4', modificadoEm: Date.parse(ANTIGO), tamanho: 1000 },
          antigo: true,
          erro: null,
          maisNovo: null,
          reserva: null,
        },
      ]);
      expect(arquivos.listar).toHaveBeenCalledWith('D:\\Programas\\Jornal');
    });

    it('a prévia lê o arquivo de uma origem "arquivo" pelo info, e sem o ffprobe', async () => {
      soltos = [arq('D:\\Filmes\\filme.mp4', RECENTE, 5)];
      await modeloDoSabado([jornal({ id: 'filme', origem: { tipo: 'arquivo', caminho: 'D:\\Filmes\\filme.mp4' } })]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});

      const res = await teste.http.get(`/api/grades/${SABADO}`);
      expect(res.body.previa[0]).toMatchObject({
        itemId: 'filme',
        arquivo: { caminho: 'D:\\Filmes\\filme.mp4' },
        antigo: false,
      });
      expect(arquivos.info).toHaveBeenCalledWith('D:\\Filmes\\filme.mp4');
      expect(arquivos.listar).not.toHaveBeenCalled();
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it('a data da grade decide o que é antigo (7 dias antes da meia-noite do dia)', async () => {
      // Modificado há 7 dias exatos da meia-noite de 12/12: ainda vale; um segundo a mais, já é antigo.
      const meiaNoite = Date.parse('2026-12-12T00:00:00-03:00');
      pastas['A'] = [{ caminho: 'A\\a.mp4', modificadoEm: meiaNoite - 7 * 86_400_000, tamanho: 1 }];
      pastas['B'] = [{ caminho: 'B\\b.mp4', modificadoEm: meiaNoite - 7 * 86_400_000 - 1000, tamanho: 1 }];
      await modeloDoSabado([
        jornal({ id: 'a', origem: { tipo: 'pasta', caminho: 'A' } }),
        jornal({ id: 'b', inicio: { tipo: 'fixo', horario: '07:00' }, origem: { tipo: 'pasta', caminho: 'B' } }),
      ]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      const { previa } = (await teste.http.get(`/api/grades/${SABADO}`)).body;
      expect(previa.map((p: { antigo: boolean }) => p.antigo)).toEqual([false, true]);
    });

    it('prévia com pasta vazia: erro no item, GET 200', async () => {
      pastas['D:\\Programas\\Jornal'] = [];
      await modeloDoSabado([jornal({ id: 'jornal' })]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});

      const res = await teste.http.get(`/api/grades/${SABADO}`);
      expect(res.status).toBe(200);
      expect(res.body.previa).toEqual([
        {
          itemId: 'jornal',
          arquivo: null,
          antigo: false,
          erro: 'a pasta "D:\\Programas\\Jornal" não tem nenhum vídeo',
          maisNovo: null,
          reserva: null,
        },
      ]);
      expect(res.body.grade.itens).toHaveLength(1);
    });

    it('um item com erro não derruba a prévia dos outros', async () => {
      pastas['D:\\Programas\\Jornal'] = [arq('D:\\Programas\\Jornal\\ep.mp4', RECENTE)];
      // "Outro" aponta para uma pasta que não existe; a reserva da missa também não existe.
      await modeloDoSabado([
        jornal({ id: 'jornal' }),
        jornal({
          id: 'outro',
          inicio: { tipo: 'fixo', horario: '08:00' },
          origem: { tipo: 'pasta', caminho: 'D:\\Nada' },
        }),
        missa({ id: 'missa' }),
      ]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});

      const res = await teste.http.get(`/api/grades/${SABADO}`);
      expect(res.status).toBe(200);
      const [primeiro, segundo, terceiro] = res.body.previa;
      expect(primeiro).toMatchObject({
        itemId: 'jornal',
        erro: null,
        arquivo: { caminho: 'D:\\Programas\\Jornal\\ep.mp4' },
      });
      expect(segundo).toEqual({
        itemId: 'outro',
        arquivo: null,
        antigo: false,
        erro: 'a pasta "D:\\Nada" não existe',
        maisNovo: null,
        reserva: null,
      });
      // A live nunca tem arquivo próprio nem erro próprio; o erro da reserva fica dentro da reserva.
      expect(terceiro).toEqual({
        itemId: 'missa',
        arquivo: null,
        antigo: false,
        erro: null,
        maisNovo: null,
        reserva: { arquivo: null, antigo: false, erro: 'o arquivo "D:\\reserva.mp4" não existe', maisNovo: null },
      });
    });

    it('um vídeo da pasta que não dá para ler: o item mostra o motivo, sem episódio, e os outros seguem', async () => {
      pastas['D:\\Programas\\Jornal'] = [arq('D:\\Programas\\Jornal\\ep.mp4', RECENTE)];
      await modeloDoSabado([
        jornal({ id: 'jornal' }),
        missa({ id: 'missa' }),
      ]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      // O disco de verdade rejeita assim (`ArquivosDoDisco.listar`) quando um vídeo da pasta não pode ser lido.
      jest.mocked(arquivos.listar).mockRejectedValueOnce(new Error('não deu para ler o vídeo "D:\\Programas\\Jornal\\ep.mp4" (EBUSY)'));

      const res = await teste.http.get(`/api/grades/${SABADO}`);
      expect(res.status).toBe(200);
      expect(res.body.previa[0]).toEqual({
        itemId: 'jornal',
        arquivo: null,
        antigo: false,
        erro: 'não deu para ler o vídeo "D:\\Programas\\Jornal\\ep.mp4" (EBUSY)',
        maisNovo: null,
        reserva: null,
      });
      expect(res.body.previa[1]).toMatchObject({ itemId: 'missa', erro: null });
    });

    it('o item Rede Minas não tem arquivo nem reserva na prévia, e não vai ao disco', async () => {
      pastas['D:\\Programas\\Jornal'] = [arq('D:\\Programas\\Jornal\\ep-10.mp4', RECENTE)];
      const rede = { id: 'rede', nome: 'Rede Minas', tipo: 'rede', inicio: { tipo: 'fixo', horario: '09:00' } };
      await modeloDoSabado([jornal({ id: 'jornal' }), rede, jornal({ id: 'fim', inicio: { tipo: 'fixo', horario: '14:00' } })]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      jest.clearAllMocks();

      const { previa } = (await teste.http.get(`/api/grades/${SABADO}`)).body;
      expect(previa.map((p: { itemId: string }) => p.itemId)).toEqual(['jornal', 'rede', 'fim']);
      expect(previa[1]).toEqual({ itemId: 'rede', arquivo: null, antigo: false, erro: null, maisNovo: null, reserva: null });
      // Só as pastas dos dois gravados foram lidas.
      expect(arquivos.listar).toHaveBeenCalledTimes(2);
    });

    it('live sem reserva: reserva null; com pasta de reserva, o episódio mais recente e se é antigo', async () => {
      pastas['D:\\Reservas'] = [arq('D:\\Reservas\\r1.mp4', ANTIGO)];
      await modeloDoSabado([
        missa({ id: 'sem', reserva: null }),
        missa({
          id: 'com',
          inicio: { tipo: 'fixo', horario: '12:00' },
          limite: '13:00',
          gravar: false,
          reserva: { tipo: 'pasta', caminho: 'D:\\Reservas' },
        }),
      ]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});

      const { previa } = (await teste.http.get(`/api/grades/${SABADO}`)).body;
      expect(previa[0]).toEqual({
        itemId: 'sem',
        arquivo: null,
        antigo: false,
        erro: null,
        maisNovo: null,
        reserva: null,
      });
      expect(previa[1]).toEqual({
        itemId: 'com',
        arquivo: null,
        antigo: false,
        erro: null,
        maisNovo: null,
        reserva: {
          arquivo: { caminho: 'D:\\Reservas\\r1.mp4', modificadoEm: Date.parse(ANTIGO), tamanho: 1000 },
          antigo: true,
          erro: null,
          maisNovo: null,
        },
      });
    });

    it('grade armada: a prévia vem do congelado, sem ffprobe; o disco só é lido nas pastas (o mais novo)', async () => {
      await gravarArmada(SABADO, [
        jornalCongelado(),
        {
          id: 'missa',
          nome: 'Missa',
          tipo: 'live',
          inicio: { tipo: 'fixo', horario: '10:00:00' },
          transicao: { tipo: 'corte' },
          gravar: false,
          gcs: [],
          input: 'SRT-1',
          limite: '11:30:00',
          reserva: { tipo: 'arquivo', caminho: 'D:\\reserva.mp4' },
          congelado: {
            tipo: 'live',
            inputKey: 'chave-1',
            reserva: { caminho: 'D:\\reserva.mp4', modificadoEm: Date.parse(RECENTE), tamanho: 9, duracaoMs: 60_000 },
          },
        },
        {
          id: 'terco',
          nome: 'Terço',
          tipo: 'live',
          inicio: { tipo: 'fixo', horario: '12:00:00' },
          transicao: { tipo: 'corte' },
          gravar: false,
          gcs: [],
          input: 'SRT-2',
          limite: '13:00:00',
          reserva: null,
          congelado: { tipo: 'live', inputKey: 'chave-2', reserva: null },
        },
      ]);

      const res = await teste.http.get(`/api/grades/${SABADO}`);
      expect(res.status).toBe(200);
      expect(res.body.grade.armada).toBe(true);
      expect(res.body.grade.armadaEm).toBe(1_700_000_000_000);
      expect(res.body.previa).toEqual([
        {
          itemId: 'jornal',
          // a prévia só leva o que é de InfoArquivo: a duração do congelado fica de fora
          arquivo: { caminho: 'D:\\Programas\\Jornal\\ep-10.mp4', modificadoEm: Date.parse(ANTIGO), tamanho: 777 },
          antigo: true,
          erro: null,
          // A pasta do Jornal não existe no disco falso: sem o mais novo, e a prévia segue a do congelado.
          maisNovo: null,
          reserva: null,
        },
        {
          itemId: 'missa',
          arquivo: null,
          antigo: false,
          erro: null,
          maisNovo: null,
          reserva: {
            arquivo: { caminho: 'D:\\reserva.mp4', modificadoEm: Date.parse(RECENTE), tamanho: 9 },
            antigo: false,
            erro: null,
            maisNovo: null,
          },
        },
        { itemId: 'terco', arquivo: null, antigo: false, erro: null, maisNovo: null, reserva: null },
      ]);
      expect(arquivos.info).not.toHaveBeenCalled();
      // Só a pasta do Jornal, para ver se chegou episódio mais novo; o arquivo fixo da reserva não é lido.
      expect(arquivos.listar).toHaveBeenCalledTimes(1);
      expect(arquivos.listar).toHaveBeenCalledWith('D:\\Programas\\Jornal');
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it(':data que não existe no calendário: 400 com o caminho', async () => {
      const res = await teste.http.get('/api/grades/2026-02-30');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        statusCode: 400,
        message: ['data: data inválida "2026-02-30"; use AAAA-MM-DD, por exemplo "2026-12-12"'],
      });
    });
  });

  describe('PUT /api/grades/:data', () => {
    const corpoValido = () => ({
      itens: [jornal({ id: 'novo', nome: 'Jornal novo' }), missa({ id: 'ao-vivo' })],
      gravacoes: [{ horario: '09:50', comando: 'iniciar' }],
    });

    async function comRascunho(): Promise<void> {
      await modeloDoSabado();
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
    }

    it('PUT do rascunho valida como o modelo', async () => {
      await comRascunho();
      const antes = (await teste.http.get(`/api/grades/${SABADO}`)).body.grade;

      const casos: Array<[object, string]> = [
        [{ itens: [jornal({ trasicao: { tipo: 'corte' } })] }, 'itens[0].trasicao: campo desconhecido'],
        [{ itens: [jornal({ inicio: { tipo: 'emSeguida' } })] }, 'o primeiro item da grade precisa ter horário fixo'],
        [
          { itens: [jornal({ id: 'x' }), jornal({ id: 'x', inicio: { tipo: 'fixo', horario: '07:00' } })] },
          'id repetido',
        ],
        [{ itens: [jornal(), missa({ limite: '09:00' })] }, 'itens[1].limite: o limite precisa ser depois do início'],
        [{ itens: [jornal()], dia: 6 }, 'dia: campo desconhecido'],
        [{}, 'itens: obrigatório'],
      ];
      for (const [corpo, trecho] of casos) {
        const res = await teste.http.put(`/api/grades/${SABADO}`).send(corpo);
        expect(res.status).toBe(400);
        expect(res.body.statusCode).toBe(400);
        expect(linhas(res)).toContain(trecho);
      }
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade).toEqual(antes); // o rascunho continua
    });

    it('PUT salva o rascunho com congelado null e devolve a grade', async () => {
      await comRascunho();
      teste.relogio.avancar(90_000);
      const res = await teste.http.put(`/api/grades/${SABADO}`).send(corpoValido());
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: SABADO,
        armada: false,
        armadaEm: null,
        itens: [
          {
            id: 'novo',
            nome: 'Jornal novo',
            tipo: 'gravado',
            inicio: { tipo: 'fixo', horario: '06:00:00' },
            transicao: { tipo: 'corte' },
            gravar: false,
            gcs: [],
            origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
            congelado: null,
          },
          {
            id: 'ao-vivo',
            nome: 'Missa',
            tipo: 'live',
            inicio: { tipo: 'fixo', horario: '10:00:00' },
            transicao: { tipo: 'fade', duracaoMs: 1000 },
            gravar: true,
            gcs: [],
            input: 'SRT-1',
            limite: '11:30:00',
            reserva: { tipo: 'arquivo', caminho: 'D:\\reserva.mp4' },
            congelado: null,
          },
        ],
        gravacoes: [{ horario: '09:50:00', comando: 'iniciar' }],
        trechos: [],
        versao: Date.parse('2026-12-10T12:01:30-03:00'),
      });
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade).toEqual(res.body);
      expect((await repositorio.findOneByOrFail({ data: SABADO })).atualizadoEm).toBe(
        Date.parse('2026-12-10T12:01:30-03:00'),
      );
    });

    it('item sem id ganha um; "congelado" que a tela devolve é aceito e não é guardado', async () => {
      await comRascunho();
      const congelado = { tipo: 'gravado', arquivo: { caminho: 'x.mp4', modificadoEm: 1, tamanho: 1, duracaoMs: 1 } };
      const res = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [jornal({ congelado })] });
      expect(res.status).toBe(200);
      expect(res.body.itens[0].id).toMatch(/^[0-9a-f]{8}$/);
      expect(res.body.itens[0].congelado).toBeNull();
      expect(res.body.gravacoes).toEqual([]); // o PUT troca tudo: sem gravacoes, nenhuma
    });

    it('PUT com itens vazios deixa a grade sem itens (ela continua existindo)', async () => {
      await comRascunho();
      const res = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [] });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: SABADO,
        armada: false,
        armadaEm: null,
        itens: [],
        gravacoes: [],
        trechos: [],
        versao: Date.parse('2026-12-10T12:00:00-03:00') + 1,
      });
      expect(await repositorio.count()).toBe(1);
    });

    it('sem grade: 404', async () => {
      const res = await teste.http.put(`/api/grades/${SABADO}`).send(corpoValido());
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ statusCode: 404, message: ['não há grade de sábado 12/12'] });
      expect(await repositorio.count()).toBe(0);
    });

    it('rascunho armado entre a leitura e a gravação do PUT: 409, e nada muda', async () => {
      await gravarArmada(SABADO, [jornalCongelado()]);
      const antes = await repositorio.findOneByOrFail({ data: SABADO });
      // O PUT leu o rascunho antes de ele ser armado (a edição da armada é de armar.spec.ts).
      const grades = teste.app.get(GradesService);
      const lida = await grades.daData(SABADO);
      jest.spyOn(grades, 'daData').mockResolvedValueOnce({ ...lida, armada: false, armadaEm: null });
      const res = await teste.http.put(`/api/grades/${SABADO}`).send(corpoValido());
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        message: ['a grade de sábado 12/12 acabou de ser armada; abra de novo e refaça a edição'],
      });
      expect(await repositorio.findOneByOrFail({ data: SABADO })).toEqual(antes);
    });

    it(':data que não existe: 400, antes do corpo', async () => {
      const res = await teste.http.put('/api/grades/2026-13-01').send({ coisa: 1 });
      expect(res.status).toBe(400);
      expect(res.body.message[0]).toMatch(/^data: data inválida "2026-13-01"/);
    });
  });

  describe('versão contra edição atropelada', () => {
    const A = jornal({ id: 'a', nome: 'A' });
    const A_RENOMEADO = jornal({ id: 'a', nome: 'A da outra pessoa' });
    const OUTRA = 'outra pessoa mudou a grade de sábado 12/12; recarregue a tela e refaça a mudança';

    async function comRascunho(): Promise<void> {
      await modeloDoSabado([A]);
      expect((await teste.http.post(`/api/grades/${SABADO}/gerar`).send({})).status).toBe(200);
    }

    it('a versão é o atualizadoEm da linha: gerar, GET e PUT devolvem a que ficou guardada', async () => {
      await modeloDoSabado([A]);
      const gerada = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      expect(gerada.body.versao).toBe((await repositorio.findOneByOrFail({ data: SABADO })).atualizadoEm);
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao).toBe(gerada.body.versao);
      const put = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A] });
      expect(put.body.versao).toBe((await repositorio.findOneByOrFail({ data: SABADO })).atualizadoEm);
    });

    it('PUT com a versão lida salva e devolve versão maior', async () => {
      await comRascunho();
      const { grade } = (await teste.http.get(`/api/grades/${SABADO}`)).body;
      const res = await teste.http
        .put(`/api/grades/${SABADO}`)
        .send({ itens: grade.itens, gravacoes: [], versao: grade.versao });
      expect(res.status).toBe(200);
      expect(res.body.versao).toBeGreaterThan(grade.versao);
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao).toBe(res.body.versao);
    });

    it('PUT com versão velha: 409 e a grade fica como a outra pessoa deixou', async () => {
      await comRascunho();
      const v = (await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao;
      const outra = await teste.http
        .put(`/api/grades/${SABADO}`)
        .send({ itens: [A_RENOMEADO], gravacoes: [], versao: v });
      expect(outra.status).toBe(200);
      const res = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A], gravacoes: [], versao: v });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ statusCode: 409, message: [OUTRA] });
      expect(res.body.message[0]).toContain('outra pessoa mudou a grade de');
      const depois = (await teste.http.get(`/api/grades/${SABADO}`)).body.grade;
      expect(depois.itens[0].nome).toBe(A_RENOMEADO.nome);
      expect(depois).toEqual(outra.body);
    });

    it('PUT com a versão de uma grade que outra pessoa gerou de novo: 409', async () => {
      await comRascunho();
      const v = (await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao;
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({ substituir: true });
      const res = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A_RENOMEADO], versao: v });
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual([OUTRA]);
    });

    it('PUT com versão de uma grade que foi apagada: 404', async () => {
      await comRascunho();
      const v = (await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao;
      await teste.http.delete(`/api/grades/${SABADO}`).send({});
      const res = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A], versao: v });
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ statusCode: 404, message: ['não há grade de sábado 12/12'] });
      expect(await repositorio.count()).toBe(0);
    });

    it('PUT sem versão continua valendo, por cima do que houver', async () => {
      await comRascunho();
      const v = (await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao;
      await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A_RENOMEADO], versao: v });
      const res = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A] });
      expect(res.status).toBe(200);
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade.itens[0].nome).toBe('A');
    });

    it('relógio parado: duas gravações seguidas têm versões diferentes', async () => {
      await comRascunho();
      const gerada = (await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao;
      const v1 = (await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A] })).body.versao;
      const v2 = (await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A], versao: v1 })).body.versao;
      expect(gerada).toBe(Date.parse('2026-12-10T12:00:00-03:00'));
      expect([v1, v2]).toEqual([gerada + 1, gerada + 2]);
      // O relógio que volta (um acerto de hora) também não repete versão.
      teste.relogio.avancar(-60_000);
      expect((await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A], versao: v2 })).body.versao).toBe(
        gerada + 3,
      );
    });

    it('gerar de novo muda a versão', async () => {
      await comRascunho();
      const v = (await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao;
      const deNovo = await teste.http.post(`/api/grades/${SABADO}/gerar`).send({ substituir: true });
      expect(deNovo.status).toBe(200);
      expect(deNovo.body.versao).toBeGreaterThan(v);
      expect((await teste.http.get(`/api/grades/${SABADO}`)).body.grade.versao).toBe(deNovo.body.versao);
    });

    it('versao null na grade: 400 com o caminho, e nada muda', async () => {
      await comRascunho();
      const antes = await repositorio.findOneByOrFail({ data: SABADO });
      const res = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A_RENOMEADO], versao: null });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        statusCode: 400,
        message: ['versao: deve ser o número que veio com a grade, não null'],
      });
      expect(await repositorio.findOneByOrFail({ data: SABADO })).toEqual(antes);
    });

    it('versao que é texto: 400 com o caminho', async () => {
      await comRascunho();
      const res = await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A], versao: '1' });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual(['versao: deve ser um número inteiro ou null, não "1"']);
    });
  });

  describe('exceções da data', () => {
    const A = jornal({ id: 'a', nome: 'A' });
    const B = jornal({ id: 'b', nome: 'B', inicio: { tipo: 'fixo', horario: '07:00' } });
    const C = jornal({ id: 'c', nome: 'C', inicio: { tipo: 'fixo', horario: '08:00' } });
    const excecoes = async () => (await teste.http.get(`/api/grades/${SABADO}`)).body.excecoes;

    it('a grade recém-gerada não tem exceções', async () => {
      await modeloDoSabado([A, B, C]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      expect(await excecoes()).toEqual({ itens: {}, tirados: [] });
    });

    it('incluído, alterado e tirados só nesta data, pelo que o PUT mudou', async () => {
      await modeloDoSabado([A, B, C]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      const novo = jornal({ id: 'd', nome: 'D', inicio: { tipo: 'fixo', horario: '09:00' } });
      await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [{ ...A, nome: 'A só hoje' }, C, novo] });
      expect(await excecoes()).toEqual({ itens: { a: 'alterado', d: 'incluido' }, tirados: ['B'] });
    });

    it('GET mostra as exceções pelo modelo de quando a grade foi gerada, não pelo de agora', async () => {
      await modeloDoSabado([A, B]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      await teste.http.put('/api/modelos/6').send({ itens: [{ ...A, nome: 'A novo' }, C] });
      expect(await excecoes()).toEqual({ itens: {}, tirados: [] });
    });

    it('gerar de novo guarda o modelo de agora', async () => {
      await modeloDoSabado([A, B]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      await teste.http.put('/api/modelos/6').send({ itens: [A, C] });
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({ substituir: true });
      await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [A, B] });
      expect(await excecoes()).toEqual({ itens: { b: 'incluido' }, tirados: ['C'] });
    });

    it('grade sem o modelo guardado (gerada antes de guardá-lo): nenhuma marca', async () => {
      await gravarArmada(SABADO, [jornalCongelado()]);
      expect((await repositorio.findOneByOrFail({ data: SABADO })).modelo).toBeNull();
      expect(await excecoes()).toEqual({ itens: {}, tirados: [] });
    });
  });

  describe('DELETE /api/grades/:data', () => {
    it('apaga o rascunho (204), e o GET passa a dar 404', async () => {
      await modeloDoSabado();
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      const res = await teste.http.delete(`/api/grades/${SABADO}`).send({});
      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      expect((await teste.http.get(`/api/grades/${SABADO}`)).status).toBe(404);
      expect(await repositorio.count()).toBe(0);
    });

    it('só apaga a grade da data', async () => {
      await modeloDoSabado([jornal({ id: 'a' })]);
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      await teste.http.post('/api/grades/2026-12-19/gerar').send({});
      await teste.http.delete(`/api/grades/${SABADO}`).send({});
      expect((await repositorio.find()).map((g) => g.data)).toEqual(['2026-12-19']);
    });

    it('sem grade: 404', async () => {
      const res = await teste.http.delete(`/api/grades/${SABADO}`).send({});
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ statusCode: 404, message: ['não há grade de sábado 12/12'] });
    });

    it('DELETE de grade armada: 409', async () => {
      await gravarArmada(SABADO, [jornalCongelado()]);
      const res = await teste.http.delete(`/api/grades/${SABADO}`).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        message: ['a grade de sábado 12/12 está armada: desarme para apagar'],
      });
      expect(await repositorio.count()).toBe(1);
    });

    it(':data que não existe: 400', async () => {
      const res = await teste.http.delete('/api/grades/2027-02-29').send({});
      expect(res.status).toBe(400);
      expect(res.body.message[0]).toMatch(/^data: data inválida/);
    });
  });

  describe('GET /api/grades?de=&ate=', () => {
    it('lista entre datas', async () => {
      await modeloDoSabado([jornal({ id: 'a' }), missa({ id: 'b' })]);
      await teste.http
        .put('/api/modelos/5')
        .send({ itens: [jornal({ id: 'sex', inicio: { tipo: 'fixo', horario: '07:30' } })] });
      await teste.http
        .put('/api/modelos/0')
        .send({ itens: [missa({ id: 'dom', inicio: { tipo: 'fixo', horario: '08:15:30' } })] });
      // geradas fora de ordem
      await teste.http.post('/api/grades/2026-12-20/gerar').send({}); // domingo, depois do intervalo
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      await teste.http.post('/api/grades/2026-12-13/gerar').send({}); // domingo
      await teste.http.post('/api/grades/2026-12-11/gerar').send({}); // sexta
      await teste.http.post('/api/grades/2026-12-04/gerar').send({}); // sexta, antes do intervalo
      await gravarArmada('2026-12-13', [jornalCongelado()]); // a de domingo, armada, com 1 item

      const res = await teste.http.get('/api/grades?de=2026-12-11&ate=2026-12-13');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        { data: '2026-12-11', armada: false, itens: 1, primeiro: '07:30:00' },
        { data: '2026-12-12', armada: false, itens: 2, primeiro: '06:00:00' },
        { data: '2026-12-13', armada: true, itens: 1, primeiro: '06:00:00' },
      ]);
    });

    it('primeiro é o horário fixo do primeiro item, ou null se a grade ficou sem itens', async () => {
      await modeloDoSabado();
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      await teste.http.put(`/api/grades/${SABADO}`).send({ itens: [] });
      const res = await teste.http.get(`/api/grades?de=${SABADO}&ate=${SABADO}`);
      expect(res.body).toEqual([{ data: SABADO, armada: false, itens: 0, primeiro: null }]);
    });

    it('as duas pontas entram, e sem grade nenhuma a lista é vazia', async () => {
      await modeloDoSabado();
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      expect((await teste.http.get(`/api/grades?de=${SABADO}&ate=${SABADO}`)).body).toHaveLength(1);
      expect((await teste.http.get('/api/grades?de=2026-12-13&ate=2026-12-20')).body).toEqual([]);
    });

    it('não lê o disco (a lista não tem prévia)', async () => {
      await modeloDoSabado();
      await teste.http.post(`/api/grades/${SABADO}/gerar`).send({});
      await teste.http.get(`/api/grades?de=${SABADO}&ate=${SABADO}`);
      expect(arquivos.listar).not.toHaveBeenCalled();
      expect(arquivos.info).not.toHaveBeenCalled();
    });

    it('31 dias de intervalo servem', async () => {
      const res = await teste.http.get('/api/grades?de=2026-12-01&ate=2027-01-01');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it('mais de 31 dias: 400', async () => {
      const res = await teste.http.get('/api/grades?de=2026-12-01&ate=2027-01-02');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ statusCode: 400, message: ['o intervalo de "de" a "ate" passa de 31 dias'] });
    });

    it('ate antes de de: 400', async () => {
      const res = await teste.http.get('/api/grades?de=2026-12-12&ate=2026-12-11');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        statusCode: 400,
        message: ['ate: precisa ser a mesma data de "de" ou depois'],
      });
    });

    it.each([
      ['sem de nem ate', '', 'de: obrigatório'],
      ['sem de', '?ate=2026-12-12', 'de: obrigatório'],
      ['sem ate', '?de=2026-12-12', 'ate: obrigatório'],
      ['de vazio', '?de=&ate=2026-12-12', 'de: não pode ficar vazio'],
      ['de que não existe', '?de=2026-02-30&ate=2026-12-12', 'de: data inválida "2026-02-30"'],
      ['ate fora do formato', '?de=2026-12-12&ate=12/12/2026', 'ate: data inválida "12/12/2026"'],
      ['de repetido', '?de=2026-12-12&de=2026-12-13&ate=2026-12-14', 'de: deve ser um texto entre aspas'],
    ])('%s: 400 com o caminho', async (_nome, consulta, linha) => {
      const res = await teste.http.get(`/api/grades${consulta}`);
      expect(res.status).toBe(400);
      expect(res.body.statusCode).toBe(400);
      expect(res.body.message).toHaveLength(1);
      expect(res.body.message[0]).toContain(linha);
    });
  });
});

describe('gerarGrade', () => {
  const modelo = (): ModeloDoDia => ({
    diaSemana: 6,
    itens: [
      {
        id: 'jornal',
        nome: 'Jornal',
        tipo: 'gravado',
        inicio: { tipo: 'fixo', horario: '06:00:00' },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [{ gcPadraoId: 'logo', referencia: 'inicio', deslocamentoMs: 0, duracaoMs: 5000 }],
        origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
      },
    ],
    gravacoes: [{ horario: '06:00:00', comando: 'iniciar' }],
    versao: 1,
  });

  it('copia itens, ids e gravações, sem nada congelado, e não armada', () => {
    const origem = modelo();
    expect(gerarGrade(origem, SABADO)).toStrictEqual({
      data: SABADO,
      armada: false,
      armadaEm: null,
      itens: [{ ...origem.itens[0], congelado: null }],
      gravacoes: origem.gravacoes,
      trechos: [],
    });
  });

  it('é uma cópia: mexer na grade não mexe no modelo', () => {
    const origem = modelo();
    const grade = gerarGrade(origem, SABADO);
    grade.itens[0].gcs[0].duracaoMs = 1;
    grade.itens[0].nome = 'Outro';
    grade.gravacoes[0].comando = 'parar';
    expect(origem).toStrictEqual(modelo());
  });
});
