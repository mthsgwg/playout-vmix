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

const redeMinas = (extra: object = {}) => ({
  nome: 'Rede Minas',
  tipo: 'rede',
  inicio: { tipo: 'fixo', horario: '09:00' },
  ...extra,
});

const VAZIO = (diaSemana: number) => ({ diaSemana, itens: [], gravacoes: [], versao: null });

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
        versao: Date.parse('2026-12-10T12:00:00-03:00'),
      });
      const ids = put.body.itens.map((i: { id: string }) => i.id);
      expect(new Set(ids).size).toBe(3);

      const get = await teste.http.get('/api/modelos/6');
      expect(get.status).toBe(200);
      expect(get.body).toEqual(put.body); // os ids gerados ficam: o GET devolve os mesmos
    });

    it('PUT do modelo com a Rede Minas no meio: 200, e o GET devolve o item como foi mandado', async () => {
      const itens = [
        jornal({ id: 'A', nome: 'A', inicio: { tipo: 'fixo', horario: '08:00' } }),
        redeMinas({ id: 'R', gravar: false, gcs: [] }),
        jornal({ id: 'B', nome: 'B', inicio: { tipo: 'fixo', horario: '14:00' } }),
      ];
      const put = await teste.http.put('/api/modelos/6').send({ itens });
      expect(put.status).toBe(200);
      const esperado = {
        id: 'R',
        nome: 'Rede Minas',
        tipo: 'rede',
        inicio: { tipo: 'fixo', horario: '09:00:00' },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
      };
      expect(put.body.itens[1]).toEqual(esperado);
      const get = await teste.http.get('/api/modelos/6');
      expect(get.body.itens.map((i: { id: string }) => i.id)).toEqual(['A', 'R', 'B']);
      expect(get.body.itens[1]).toEqual(esperado);
    });

    it('as respostas são ModeloDoDia: diaSemana, itens, gravacoes e versao, sem mais nada', async () => {
      const put = await teste.http.put('/api/modelos/0').send({ itens: [jornal()] });
      expect(Object.keys(put.body).sort()).toEqual(['diaSemana', 'gravacoes', 'itens', 'versao']);
      expect(Object.keys((await teste.http.get('/api/modelos/0')).body).sort()).toEqual([
        'diaSemana',
        'gravacoes',
        'itens',
        'versao',
      ]);
      expect(Object.keys((await teste.http.get('/api/modelos')).body[0]).sort()).toEqual([
        'diaSemana',
        'gravacoes',
        'itens',
        'versao',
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

  describe('versão contra edição atropelada', () => {
    const A = jornal({ id: 'a' });
    const OUTRA = 'outra pessoa mudou o modelo de sábado; recarregue a tela e refaça a mudança';
    const repositorio = () => teste.app.get<Repository<ModeloEntidade>>(getRepositoryToken(ModeloEntidade));

    it('a versão é o atualizadoEm da linha: o PUT e o GET devolvem a mesma', async () => {
      const put = await teste.http.put('/api/modelos/6').send({ itens: [A] });
      const guardada = (await repositorio().findOneByOrFail({ diaSemana: 6 })).atualizadoEm;
      expect(put.body.versao).toBe(guardada);
      expect((await teste.http.get('/api/modelos/6')).body.versao).toBe(guardada);
      expect((await teste.http.get('/api/modelos')).body[6].versao).toBe(guardada);
    });

    it('dia sem modelo tem versão null; PUT com null cria; outro PUT com null: 409', async () => {
      expect((await teste.http.get('/api/modelos/6')).body.versao).toBeNull();
      const criado = await teste.http.put('/api/modelos/6').send({ itens: [A], gravacoes: [], versao: null });
      expect(criado.status).toBe(200);
      expect(criado.body.versao).toEqual(expect.any(Number));

      const res = await teste.http
        .put('/api/modelos/6')
        .send({ itens: [jornal({ id: 'b', nome: 'B' })], gravacoes: [], versao: null });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ statusCode: 409, message: [OUTRA] });
      expect((await teste.http.get('/api/modelos/6')).body).toEqual(criado.body); // o da outra pessoa fica
    });

    it('modelo: PUT com versão velha 409; tirar todos os itens com a versão certa apaga e volta a null', async () => {
      const v1 = (await teste.http.put('/api/modelos/6').send({ itens: [A], versao: null })).body.versao;
      const outra = await teste.http
        .put('/api/modelos/6')
        .send({ itens: [jornal({ id: 'a', nome: 'A da outra pessoa' })], gravacoes: [], versao: v1 });
      expect(outra.status).toBe(200);
      const v2 = outra.body.versao;
      expect(v2).toBeGreaterThan(v1);

      const velha = await teste.http.put('/api/modelos/6').send({ itens: [A], gravacoes: [], versao: v1 });
      expect(velha.status).toBe(409);
      expect(velha.body).toEqual({ statusCode: 409, message: [OUTRA] });
      const apagarVelha = await teste.http.put('/api/modelos/6').send({ itens: [], gravacoes: [], versao: v1 });
      expect(apagarVelha.status).toBe(409);
      expect((await teste.http.get('/api/modelos/6')).body).toEqual(outra.body);

      const apagar = await teste.http.put('/api/modelos/6').send({ itens: [], gravacoes: [], versao: v2 });
      expect(apagar.status).toBe(200);
      expect(apagar.body).toEqual(VAZIO(6));
      expect(await repositorio().count()).toBe(0);
      expect((await teste.http.get('/api/modelos/6')).body.versao).toBeNull();
    });

    it('tirar todos os itens com versão null de um dia que ganhou modelo: 409, e o modelo fica', async () => {
      await teste.http.put('/api/modelos/6').send({ itens: [A] });
      const res = await teste.http.put('/api/modelos/6').send({ itens: [], versao: null });
      expect(res.status).toBe(409);
      expect(res.body.message).toEqual([OUTRA]);
      expect(await repositorio().count()).toBe(1);
    });

    it('versão de um modelo que outra pessoa apagou: 409, e o dia continua sem modelo', async () => {
      const v = (await teste.http.put('/api/modelos/6').send({ itens: [A] })).body.versao;
      await teste.http.put('/api/modelos/6').send({ itens: [], versao: v });
      const res = await teste.http.put('/api/modelos/6').send({ itens: [A], versao: v });
      expect(res.status).toBe(409);
      expect(await repositorio().count()).toBe(0);
    });

    it('PUT sem versão continua valendo, por cima do que houver', async () => {
      const v = (await teste.http.put('/api/modelos/6').send({ itens: [A] })).body.versao;
      const res = await teste.http.put('/api/modelos/6').send({ itens: [jornal({ id: 'b' })] });
      expect(res.status).toBe(200);
      expect(res.body.versao).toBeGreaterThan(v);
      expect((await teste.http.get('/api/modelos/6')).body.itens.map((i: { id: string }) => i.id)).toEqual(['b']);
      expect((await teste.http.put('/api/modelos/6').send({ itens: [] })).body).toEqual(VAZIO(6));
    });

    it('relógio parado: duas gravações seguidas têm versões diferentes', async () => {
      const v1 = (await teste.http.put('/api/modelos/6').send({ itens: [A] })).body.versao;
      const v2 = (await teste.http.put('/api/modelos/6').send({ itens: [A] })).body.versao;
      const v3 = (await teste.http.put('/api/modelos/6').send({ itens: [A], versao: v2 })).body.versao;
      expect(v1).toBe(Date.parse('2026-12-10T12:00:00-03:00'));
      expect(v2).toBe(v1 + 1);
      expect(v3).toBe(v1 + 2);
      // O relógio que volta (um acerto de hora) também não repete versão.
      teste.relogio.avancar(-60_000);
      expect((await teste.http.put('/api/modelos/6').send({ itens: [A], versao: v3 })).body.versao).toBe(v1 + 3);
    });

    it.each([
      ['texto', '77', 'versao: deve ser um número inteiro ou null, não "77"'],
      ['fração', 1.5, 'versao: deve ser um número inteiro ou null, não 1.5'],
    ])('versao %s: 400 com o caminho, e nada muda', async (_nome, versao, linha) => {
      const res = await teste.http.put('/api/modelos/6').send({ itens: [A], versao });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ statusCode: 400, message: [linha] });
      expect(await repositorio().count()).toBe(0);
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

    it('Rede Minas seguida de um item em seguida: 400 com o texto do problema, e nada é guardado', async () => {
      const res = await teste.http.put('/api/modelos/6').send({
        itens: [
          jornal({ id: 'A', inicio: { tipo: 'fixo', horario: '08:00' } }),
          redeMinas({ id: 'R' }),
          jornal({ id: 'B', inicio: { tipo: 'emSeguida' } }),
        ],
      });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        statusCode: 400,
        message: ['item "R": o item seguinte a uma Rede Minas precisa ter horário fixo (a Rede Minas fica no ar até ele)'],
      });
      expect((await teste.http.get('/api/modelos/6')).body).toEqual(VAZIO(6));
    });

    it('Rede Minas que grava ou tem GC: 400 com o caminho do campo', async () => {
      const grava = await teste.http.put('/api/modelos/6').send({ itens: [redeMinas({ gravar: true })] });
      expect(grava.status).toBe(400);
      expect(grava.body.message).toEqual(['itens[0].gravar: o item Rede Minas não grava (use false ou tire o campo)']);

      const gc = { gcPadraoId: 'g', referencia: 'inicio', deslocamentoMs: 0, duracaoMs: 1000 };
      const comGc = await teste.http.put('/api/modelos/6').send({ itens: [redeMinas({ gcs: [gc] })] });
      expect(comGc.status).toBe(400);
      expect(comGc.body.message).toEqual(['itens[0].gcs: o item Rede Minas não tem GCs (use [] ou tire o campo)']);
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
