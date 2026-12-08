import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ModeloEntidade } from './modelo.entity';
import { ModelosService } from './modelos.service';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';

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

const VAZIO = (diaSemana: number) => ({ diaSemana, itens: [], gravacoes: [] });

describe('modelos (grade modelo por dia da semana)', () => {
  let teste: AppDeTeste;
  let linhasDoLog: string[];

  beforeEach(async () => {
    linhasDoLog = [];
    const registrar = (m: string) => linhasDoLog.push(m);
    teste = await criarAppDeTeste({ dependencias: { log: { info: registrar, erro: registrar } } });
  });

  afterEach(async () => {
    await teste.fechar();
  });

  const linhas = (res: { body: { message: string[] } }): string => res.body.message.join('\n');

  describe('PUT e GET', () => {
    it('PUT e GET devolvem o modelo com ids gerados', async () => {
      const put = await teste.http.put('/api/modelos/6').send({
        itens: [jornal(), missa({ id: 'missa' }), jornal({ inicio: { tipo: 'emSeguida' }, nome: 'Programa' })],
        gravacoes: [
          { horario: '09:55', comando: 'iniciar' },
          { horario: '11:30', comando: 'parar' },
        ],
      });
      expect(put.status).toBe(200);
      expect(put.body).toEqual({
        diaSemana: 6,
        itens: [
          {
            id: expect.stringMatching(/^[0-9a-f]{8}$/),
            nome: 'Jornal',
            tipo: 'gravado',
            inicio: { tipo: 'fixo', horario: '06:00:00' },
            transicao: { tipo: 'corte' },
            gravar: false,
            gcs: [],
            origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
          },
          {
            id: 'missa',
            nome: 'Missa',
            tipo: 'live',
            inicio: { tipo: 'fixo', horario: '10:00:00' },
            transicao: { tipo: 'fade', duracaoMs: 1000 },
            gravar: true,
            gcs: [],
            input: 'SRT-1',
            limite: '11:30:00',
            reserva: { tipo: 'arquivo', caminho: 'D:\\reserva.mp4' },
          },
          expect.objectContaining({
            id: expect.stringMatching(/^[0-9a-f]{8}$/),
            nome: 'Programa',
            inicio: { tipo: 'emSeguida' },
          }),
        ],
        gravacoes: [
          { horario: '09:55:00', comando: 'iniciar' },
          { horario: '11:30:00', comando: 'parar' },
        ],
      });
      const ids = put.body.itens.map((i: { id: string }) => i.id);
      expect(new Set(ids).size).toBe(3);

      const get = await teste.http.get('/api/modelos/6');
      expect(get.status).toBe(200);
      expect(get.body).toEqual(put.body); // os ids gerados ficam: o GET devolve os mesmos
    });

    it('as respostas são ModeloDoDia: diaSemana, itens e gravacoes, sem mais nada', async () => {
      const put = await teste.http.put('/api/modelos/0').send({ itens: [jornal()] });
      expect(Object.keys(put.body).sort()).toEqual(['diaSemana', 'gravacoes', 'itens']);
      expect(Object.keys((await teste.http.get('/api/modelos/0')).body).sort()).toEqual([
        'diaSemana',
        'gravacoes',
        'itens',
      ]);
      expect(Object.keys((await teste.http.get('/api/modelos')).body[0]).sort()).toEqual([
        'diaSemana',
        'gravacoes',
        'itens',
      ]);
    });

    it('um PUT troca o modelo do dia inteiro (e não mexe nos outros dias)', async () => {
      await teste.http.put('/api/modelos/1').send({ itens: [jornal({ id: 'seg' })] });
      await teste.http.put('/api/modelos/2').send({ itens: [jornal({ id: 'ter' })] });
      teste.relogio.avancar(60_000);
      await teste.http.put('/api/modelos/1').send({ itens: [jornal({ id: 'seg2', nome: 'Novo' })], gravacoes: [] });

      const seg = (await teste.http.get('/api/modelos/1')).body;
      expect(seg.itens.map((i: { id: string }) => i.id)).toEqual(['seg2']);
      expect((await teste.http.get('/api/modelos/2')).body.itens.map((i: { id: string }) => i.id)).toEqual(['ter']);
    });

    it('"congelado", que a tela devolve do que leu, é aceito e não é guardado', async () => {
      const res = await teste.http.put('/api/modelos/3').send({ itens: [jornal({ id: 'a', congelado: null })] });
      expect(res.status).toBe(200);
      expect(res.body.itens[0]).not.toHaveProperty('congelado');
    });

    it('guarda a hora do serviço em atualizadoEm', async () => {
      const repositorio = teste.app.get<Repository<ModeloEntidade>>(getRepositoryToken(ModeloEntidade));
      await teste.http.put('/api/modelos/4').send({ itens: [jornal()] });
      expect((await repositorio.findOneByOrFail({ diaSemana: 4 })).atualizadoEm).toBe(
        Date.parse('2026-12-10T12:00:00-03:00'),
      );
      teste.relogio.avancar(90_000);
      await teste.http.put('/api/modelos/4').send({ itens: [jornal()] });
      expect((await repositorio.findOneByOrFail({ diaSemana: 4 })).atualizadoEm).toBe(
        Date.parse('2026-12-10T12:01:30-03:00'),
      );
      expect(await repositorio.count()).toBe(1);
    });
  });

  describe('GET /api/modelos', () => {
    it('os 7 dias, de 0 a 6, e o dia sem modelo vem com listas vazias', async () => {
      await teste.http.put('/api/modelos/5').send({ itens: [jornal({ id: 'sex' })] });
      await teste.http.put('/api/modelos/0').send({ itens: [missa({ id: 'dom' })] });

      const res = await teste.http.get('/api/modelos');
      expect(res.status).toBe(200);
      expect(res.body.map((m: { diaSemana: number }) => m.diaSemana)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(res.body[0].itens.map((i: { id: string }) => i.id)).toEqual(['dom']);
      expect(res.body[5].itens.map((i: { id: string }) => i.id)).toEqual(['sex']);
      for (const dia of [1, 2, 3, 4, 6]) expect(res.body[dia]).toEqual(VAZIO(dia));
    });

    it('sem nenhum modelo: os 7 dias vazios', async () => {
      const res = await teste.http.get('/api/modelos');
      expect(res.body).toEqual([0, 1, 2, 3, 4, 5, 6].map(VAZIO));
    });

    it('cada dia é o do seu número (um PUT no dia 6 não aparece no 0)', async () => {
      await teste.http.put('/api/modelos/6').send({ itens: [jornal({ id: 'sab' })] });
      const res = await teste.http.get('/api/modelos');
      expect(res.body[6].itens[0].id).toBe('sab');
      expect(res.body[0].itens).toEqual([]);
    });
  });

  describe('GET /api/modelos/:dia', () => {
    it('dia sem modelo: listas vazias', async () => {
      const res = await teste.http.get('/api/modelos/2');
      expect(res.status).toBe(200);
      expect(res.body).toEqual(VAZIO(2));
    });

    it('o service entrega o mesmo ao resto do serviço (doDia)', async () => {
      const modelos = teste.app.get(ModelosService);
      expect(await modelos.doDia(3)).toEqual(VAZIO(3));
      await teste.http.put('/api/modelos/3').send({ itens: [jornal({ id: 'qua' })] });
      expect((await modelos.doDia(3)).itens.map((i) => i.id)).toEqual(['qua']);
    });
  });

  describe('itens vazios', () => {
    it('itens vazios: o dia fica sem modelo', async () => {
      const repositorio = teste.app.get<Repository<ModeloEntidade>>(getRepositoryToken(ModeloEntidade));
      await teste.http
        .put('/api/modelos/6')
        .send({ itens: [jornal({ id: 'a' })], gravacoes: [{ horario: '06:00', comando: 'iniciar' }] });
      expect(await repositorio.count()).toBe(1);

      const put = await teste.http.put('/api/modelos/6').send({ itens: [] });
      expect(put.status).toBe(200);
      expect(put.body).toEqual(VAZIO(6));
      expect(await repositorio.count()).toBe(0); // a linha sai do banco
      expect((await teste.http.get('/api/modelos/6')).body).toEqual(VAZIO(6));
      expect((await teste.http.get('/api/modelos')).body[6]).toEqual(VAZIO(6));
    });

    it('dia que nunca teve modelo: itens vazios também responde 200 com o dia vazio', async () => {
      const put = await teste.http
        .put('/api/modelos/1')
        .send({ itens: [], gravacoes: [{ horario: '06:00', comando: 'iniciar' }] });
      expect(put.status).toBe(200);
      expect(put.body).toEqual(VAZIO(1));
    });
  });

  describe('o que o PUT recusa', () => {
    it('campo desconhecido: 400 com o caminho', async () => {
      const res = await teste.http.put('/api/modelos/6').send({ itens: [jornal({ trasicao: { tipo: 'corte' } })] });
      expect(res.status).toBe(400);
      expect(res.body.statusCode).toBe(400);
      expect(Array.isArray(res.body.message)).toBe(true);
      expect(linhas(res)).toContain('itens[0].trasicao: campo desconhecido');
    });

    it('campo desconhecido no corpo', async () => {
      const res = await teste.http.put('/api/modelos/6').send({ itens: [jornal()], diaSemana: 6 });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual([expect.stringMatching(/^diaSemana: campo desconhecido/)]);
    });

    it('primeiro item em seguida: 400', async () => {
      const res = await teste.http.put('/api/modelos/6').send({ itens: [jornal({ inicio: { tipo: 'emSeguida' } })] });
      expect(res.status).toBe(400);
      expect(linhas(res)).toContain('o primeiro item da grade precisa ter horário fixo');
    });

    it('limite antes do início: 400', async () => {
      const res = await teste.http.put('/api/modelos/6').send({ itens: [jornal(), missa({ limite: '09:00' })] });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        statusCode: 400,
        message: ['itens[1].limite: o limite precisa ser depois do início (nada passa da meia-noite)'],
      });
    });

    it('id repetido: 400', async () => {
      const res = await teste.http.put('/api/modelos/6').send({
        itens: [jornal({ id: 'x' }), jornal({ id: 'x', inicio: { tipo: 'fixo', horario: '07:00' } })],
      });
      expect(res.status).toBe(400);
      expect(linhas(res)).toContain('id repetido');
    });

    it('vários problemas: todas as linhas, sem repetir', async () => {
      const res = await teste.http.put('/api/modelos/6').send({
        itens: [
          jornal({ id: 'a', inicio: { tipo: 'emSeguida' } }),
          jornal({ id: 'a', inicio: { tipo: 'fixo', horario: '08:00' } }),
          jornal({ id: 'a', inicio: { tipo: 'fixo', horario: '07:00' } }),
        ],
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual([
        'item "a": o primeiro item da grade precisa ter horário fixo (não pode ser "emSeguida")',
        'item "a": id repetido (cada item precisa de um id só dele)',
        'item "a": horário fixo fora de ordem (precisa ser depois do horário fixo do item anterior)',
      ]);
    });

    it('erro de leitura: só a linha do primeiro campo ruim', async () => {
      const res = await teste.http.put('/api/modelos/6').send({
        itens: [
          jornal(),
          jornal({ gcs: [{ gcPadraoId: 'g', referencia: 'inicio', deslocamentoMs: -1, duracaoMs: 1 }] }),
        ],
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual([
        'itens[1].gcs[0].deslocamentoMs: deve ser um número inteiro maior ou igual a zero, não -1',
      ]);
    });

    it('recusado, o modelo que já existia continua', async () => {
      await teste.http.put('/api/modelos/6').send({ itens: [jornal({ id: 'bom' })] });
      expect((await teste.http.put('/api/modelos/6').send({ itens: [jornal({ id: 'x', nome: '' })] })).status).toBe(
        400,
      );
      expect((await teste.http.get('/api/modelos/6')).body.itens.map((i: { id: string }) => i.id)).toEqual(['bom']);
    });

    it.each([
      ['sem corpo', undefined],
      ['corpo que não é objeto (lista)', []],
      ['sem itens', {}],
      ['itens que não é lista', { itens: 'x' }],
      ['itens null', { itens: null }],
    ])('%s: 400 com o caminho "itens"', async (_nome, corpo) => {
      const pedido = teste.http.put('/api/modelos/6').set('Content-Type', 'application/json');
      const res = await (corpo === undefined ? pedido : pedido.send(corpo as object));
      expect(res.status).toBe(400);
      expect(res.body.message).toHaveLength(1);
      expect(res.body.message[0]).toMatch(/^itens: /);
    });

    it('corpo que é texto: 415, antes da leitura (a API só aceita JSON)', async () => {
      const res = await teste.http.put('/api/modelos/6').send('itens');
      expect(res.status).toBe(415);
      expect(res.body).toEqual({ statusCode: 415, message: ['tipo de conteúdo não aceito: envie application/json'] });
    });

    it('corpo com JSON malformado: 400 com a dica do JSON', async () => {
      const res = await teste.http.put('/api/modelos/6').set('Content-Type', 'application/json').send('{ "itens": [ ');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        statusCode: 400,
        message: ['requisição inválida (confira se o corpo é um JSON válido)'],
      });
    });
  });

  describe(':dia', () => {
    const DIA_INVALIDO = {
      statusCode: 400,
      message: ['dia da semana inválido: use 0 (domingo) a 6 (sábado)'],
    };

    it.each(['7', '-1', '1.5', 'abc', '01', '00', '10', '+1', '1e0', '0x1', '%201', '1%20', 'null'])(
      'dia %j: 400 no GET e no PUT',
      async (dia) => {
        const get = await teste.http.get(`/api/modelos/${dia}`);
        expect(get.status).toBe(400);
        expect(get.body).toEqual(DIA_INVALIDO);
        const put = await teste.http.put(`/api/modelos/${dia}`).send({ itens: [jornal()] });
        expect(put.status).toBe(400);
        expect(put.body).toEqual(DIA_INVALIDO);
      },
    );

    it('dia 7: 400, e o PUT não guarda nada', async () => {
      const put = await teste.http.put('/api/modelos/7').send({ itens: [jornal()] });
      expect(put.status).toBe(400);
      expect(put.body).toEqual(DIA_INVALIDO);
      expect((await teste.http.get('/api/modelos')).body).toEqual([0, 1, 2, 3, 4, 5, 6].map(VAZIO));
    });

    it('dia inválido vale antes do corpo', async () => {
      const res = await teste.http.put('/api/modelos/9').send({ coisa: 1 });
      expect(res.body).toEqual(DIA_INVALIDO);
    });

    it.each([0, 1, 2, 3, 4, 5, 6])('dia %i serve', async (dia) => {
      expect((await teste.http.get(`/api/modelos/${dia}`)).body).toEqual(VAZIO(dia));
    });

    it('% malformado na URL: 400 com message em lista, e nada no log', async () => {
      // O Express lança um URIError (status 400, sem `expose`); o Nest o troca por BadRequestException antes do filtro.
      const res = await teste.http.get('/api/modelos/%E0%A4%A');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ statusCode: 400, message: ['requisição inválida'] });
      expect(linhasDoLog).toEqual([]);

      const put = await teste.http.put('/api/modelos/%E0%A4%A').send({ itens: [jornal()] });
      expect(put.status).toBe(400);
      expect(put.body).toEqual({ statusCode: 400, message: ['requisição inválida'] });
      expect(linhasDoLog).toEqual([]);
    });
  });

  describe('outros métodos', () => {
    it('DELETE não existe: 404 no formato do serviço', async () => {
      const res = await teste.http.delete('/api/modelos/6').send({});
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ statusCode: 404, message: ['rota não encontrada'] });
    });
  });
});
