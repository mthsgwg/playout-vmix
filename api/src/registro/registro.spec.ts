import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CentralFalsa } from '../adaptadores/testes/central-falsa';
import { GradeEntidade } from '../grades/grade.entity';
import { somarDias } from '../grades/horarios';
import { ItemDia } from '../grades/tipos';
import { SistemaDeArquivos } from '../midia/arquivos';
import { Episodio } from '../midia/episodio';
import { LeitorDeMidia } from '../midia/leitor-de-midia';
import { AcaoGc, Fato, Instante } from '../motor';
import { h } from '../motor/testes/tempo';
import { FatoSalvo } from '../no-ar/fato.entity';
import { PlayoutService } from '../no-ar/playout.service';
import { TipoEvento } from '../servico/evento.entity';
import { EventosService } from '../servico/eventos.service';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { criarRuntimeDeTeste, RuntimeDeTeste } from '../servico/testes/runtime-de-teste';

const SEXTA = '2026-12-11';
const SABADO = '2026-12-12';
const DOMINGO = '2026-12-13';
/** Um horário de `data`. */
const em = (data: string, hora: string): Instante => h(`${data} ${hora}`);
const iso = (data: string, hora: string): string => `${data}T${hora}-03:00`;
/** O domingo ao meio-dia: o sábado e a sexta já acabaram. */
const DEPOIS = iso(DOMINGO, '12:00:00');

const BOM = '\uFEFF';
const ERRO_INTERNO = { statusCode: 500, message: ['erro interno do serviço'] };

// Nenhum teste daqui toca o disco nem o ffprobe: o registro só lê a grade já armada.
const arquivos: SistemaDeArquivos = {
  info: async () => {
    throw new Error('disco falso: o registro não lê o disco');
  },
  listar: async () => {
    throw new Error('disco falso: o registro não lê o disco');
  },
  espacoLivre: async () => 0,
};
const midia: LeitorDeMidia = {
  duracaoMs: async () => {
    throw new Error('ffprobe falso: o registro não lê a mídia');
  },
};

const episodio = (caminho: string, minutos: number): Episodio => ({
  caminho,
  modificadoEm: Date.parse('2026-12-10T10:00:00-03:00'),
  tamanho: 1000,
  duracaoMs: minutos * 60_000,
});

const caminhoDe = (id: string): string => `D:\\${id}.mp4`;

const inicioEm = (horario: string | null): ItemDia['inicio'] =>
  horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario };

/** Um item gravado já armado (com o episódio congelado). */
const gravado = (
  id: string,
  nome: string,
  minutos: number,
  horario: string | null,
  gcs: AcaoGc[] = [],
): ItemDia => ({
  id,
  nome,
  tipo: 'gravado',
  inicio: inicioEm(horario),
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs,
  origem: { tipo: 'arquivo', caminho: caminhoDe(id) },
  congelado: { tipo: 'gravado', arquivo: episodio(caminhoDe(id), minutos) },
});

/** Uma live já armada, no input `chave` do vMix, com ou sem reserva (em minutos). */
const live = (
  id: string,
  nome: string,
  horario: string,
  limite: string,
  chave: string,
  reservaMinutos: number | null = null,
): ItemDia => ({
  id,
  nome,
  tipo: 'live',
  inicio: inicioEm(horario),
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
  input: `SRT ${nome}`,
  limite,
  reserva: reservaMinutos === null ? null : { tipo: 'arquivo', caminho: caminhoDe(`reserva-${id}`) },
  congelado: {
    tipo: 'live',
    inputKey: chave,
    reserva: reservaMinutos === null ? null : episodio(caminhoDe(`reserva-${id}`), reservaMinutos),
  },
});

const gcDoInicio = (gcPadraoId: string): AcaoGc => ({
  gcPadraoId,
  referencia: 'inicio',
  deslocamentoMs: 5_000,
  duracaoMs: 8_000,
});
const gcDoFim = (gcPadraoId: string): AcaoGc => ({
  gcPadraoId,
  referencia: 'fim',
  deslocamentoMs: 120_000,
  duracaoMs: 10_000,
});

const sinal = (input: string, presente: boolean, quando: Instante): Fato => ({
  tipo: 'sinal',
  input,
  presente,
  em: quando,
});
const arquivoFalhou = (itemId: string, quando: Instante): Fato => ({
  tipo: 'arquivoFalhou',
  itemId,
  alvo: 'item',
  caminho: caminhoDe(itemId),
  em: quando,
});

interface Servico {
  teste: AppDeTeste;
  playout: PlayoutService;
  rt: RuntimeDeTeste;
  eventos: EventosService;
  grades: Repository<GradeEntidade>;
  fatos: Repository<FatoSalvo>;
  /** Grava a grade armada direto no banco: armar é de outra tarefa. O runtime só a conhece depois de `recarregar`. */
  armar(data: string, itens: ItemDia[]): Promise<void>;
  /** Guarda os fatos que o motor teria produzido na data. */
  guardarFatos(data: string, fatos: Fato[]): Promise<void>;
  guardarEvento(data: string, quando: Instante, tipo: TipoEvento, texto: string, chave?: string): Promise<void>;
  /** O registro: `GET /api/registro/:data`. */
  registro(data: string): Promise<{ status: number; body: any }>;
}

describe('registro do que foi ao ar', () => {
  const abertos: AppDeTeste[] = [];
  /** As gravações presas por um teste (para o fato estar só na memória): soltas antes de fechar o serviço. */
  const presas: Array<() => void> = [];

  afterEach(async () => {
    for (const soltar of presas.splice(0)) soltar();
    for (const aberto of abertos.splice(0)) await aberto.fechar();
  });

  async function subir(agora: string, central: CentralFalsa = new CentralFalsa()): Promise<Servico> {
    const rt = criarRuntimeDeTeste();
    const teste = await criarAppDeTeste({
      agora,
      dependencias: { criarRuntime: rt.criarRuntime, avisos: rt.avisos, arquivos, midia, central },
    });
    abertos.push(teste);
    const grades = teste.app.get<Repository<GradeEntidade>>(getRepositoryToken(GradeEntidade));
    const fatos = teste.app.get<Repository<FatoSalvo>>(getRepositoryToken(FatoSalvo));
    const eventos = teste.app.get(EventosService);
    return {
      teste,
      playout: teste.app.get(PlayoutService),
      rt,
      eventos,
      grades,
      fatos,
      armar: async (data, itens) => {
        await grades.save({ data, armada: true, armadaEm: 1, itens, gravacoes: [], atualizadoEm: 1 });
      },
      guardarFatos: async (data, lista) => {
        await fatos.insert(lista.map((fato) => ({ data, fato })));
      },
      guardarEvento: (data, quando, tipo, texto, chave) => eventos.registrar({ data, em: quando, tipo, texto, chave }),
      registro: (data) => teste.http.get(`/api/registro/${data}`),
    };
  }

  /**
   * A grade do sábado que cobre os resultados mais comuns: um gravado que vai até o fim (com um GC), uma live que
   * entra 2 min depois do início e vai até o limite, um gravado cortado pelo fixo seguinte e um que falha no meio.
   */
  async function sabadoDeDomingo(): Promise<Servico> {
    const servico = await subir(DEPOIS);
    await servico.armar(SABADO, [
      gravado('jornal', 'Jornal "da Manhã"', 30, '09:00:00', [gcDoInicio('gc1')]),
      live('missa', 'Missa', '10:00:00', '11:00:00', 'KEY-SRT'),
      gravado('doc', 'Documentário', 30, null),
      gravado('boletim', 'Boletim', 15, '11:15:00'),
    ]);
    await servico.guardarFatos(SABADO, [
      sinal('KEY-SRT', true, em(SABADO, '10:02:00')),
      arquivoFalhou('boletim', em(SABADO, '11:16:00')),
    ]);
    return servico;
  }

  describe('GET /api/registro', () => {
    const QUINTA = '2026-12-10';
    const hoje = iso(QUINTA, '12:00:00');

    /** Uma linha de grade gravada direto no banco: armada ou só rascunho. */
    const linhaDeGrade = (data: string, armada: boolean): GradeEntidade => ({
      data,
      armada,
      armadaEm: armada ? 1 : null,
      itens: [],
      gravacoes: [],
      trechos: null,
      modelo: null,
      atualizadoEm: 1,
    });

    it('as datas armadas até hoje, da mais nova', async () => {
      const { teste, grades } = await subir(hoje);
      // Armadas: 05, 10 (hoje) e 12 (depois de hoje). Não armada: 09.
      await grades.save([
        linhaDeGrade('2026-12-05', true),
        linhaDeGrade('2026-12-09', false),
        linhaDeGrade(QUINTA, true),
        linhaDeGrade(SABADO, true),
      ]);

      const res = await teste.http.get('/api/registro').expect(200);

      expect(res.body).toEqual([QUINTA, '2026-12-05']);
    });

    it('sem nenhuma grade armada, uma lista vazia', async () => {
      const { teste, grades } = await subir(hoje);
      expect((await teste.http.get('/api/registro').expect(200)).body).toEqual([]);

      await grades.save(linhaDeGrade('2026-12-09', false));
      expect((await teste.http.get('/api/registro').expect(200)).body).toEqual([]);
    });

    it('no máximo 60 datas: as mais novas', async () => {
      const { teste, grades } = await subir(hoje);
      // 65 dias seguidos até hoje, gravados do mais velho para o mais novo.
      const datas = Array.from({ length: 65 }, (_, i) => somarDias(QUINTA, i - 64));
      await grades.save(datas.map((data) => linhaDeGrade(data, true)));

      const { body } = await teste.http.get('/api/registro').expect(200);

      expect(body).toHaveLength(60);
      expect(body[0]).toBe(QUINTA);
      expect(body[59]).toBe(somarDias(QUINTA, -59));
      expect(body).toEqual([...body].sort().reverse());
    });

    it('o dia muda à meia-noite de Brasília: hoje entra, amanhã não', async () => {
      const { teste, grades } = await subir(iso(QUINTA, '23:59:59'));
      await grades.save([linhaDeGrade(QUINTA, true), linhaDeGrade('2026-12-11', true)]);
      expect((await teste.http.get('/api/registro').expect(200)).body).toEqual([QUINTA]);

      teste.relogio.avancar(1000);
      expect((await teste.http.get('/api/registro').expect(200)).body).toEqual(['2026-12-11', QUINTA]);
    });

    it('com a barra no fim é a mesma lista, e a rota de uma data continua sua', async () => {
      const { teste, grades, armar } = await subir(hoje);
      await armar(QUINTA, [gravado('jornal', 'Jornal', 30, '09:00:00')]);
      await grades.save(linhaDeGrade('2026-12-05', true));

      expect((await teste.http.get('/api/registro/').expect(200)).body).toEqual([QUINTA, '2026-12-05']);
      expect((await teste.http.get(`/api/registro/${QUINTA}`).expect(200)).body).toMatchObject({ data: QUINTA });
      await teste.http.get(`/api/registro/${QUINTA}/csv`).expect(200);
    });
  });

  describe('GET /api/registro/:data', () => {
    it('registro de grade passada: previsto, real e resultado', async () => {
      const { registro } = await sabadoDeDomingo();

      const resposta = await registro(SABADO);

      expect(resposta.status).toBe(200);
      expect(resposta.body).toEqual({
        data: SABADO,
        itens: [
          {
            itemId: 'jornal',
            nome: 'Jornal "da Manhã"',
            tipo: 'gravado',
            previstoInicio: '09:00:00',
            previstoFim: '09:30:00',
            realInicio: '09:00:00',
            realFim: '09:30:00',
            noArDesde: '09:00:00',
            desfecho: 'ok',
            resultado: 'ok',
          },
          {
            itemId: 'missa',
            nome: 'Missa',
            tipo: 'live',
            previstoInicio: '10:00:00',
            previstoFim: '11:00:00',
            realInicio: '10:00:00',
            realFim: '11:00:00',
            // O sinal só veio 2 min depois: a live entra no ar com ele, não no início da janela.
            noArDesde: '10:02:00',
            desfecho: 'limite',
            resultado: 'ok (limite)',
          },
          {
            itemId: 'doc',
            nome: 'Documentário',
            tipo: 'gravado',
            previstoInicio: '11:00:00',
            previstoFim: '11:15:00',
            realInicio: '11:00:00',
            realFim: '11:15:00',
            noArDesde: '11:00:00',
            desfecho: 'cortadoPorFixo',
            resultado: 'cortado pelo fixo',
          },
          {
            itemId: 'boletim',
            nome: 'Boletim',
            tipo: 'gravado',
            previstoInicio: '11:15:00',
            previstoFim: '11:30:00',
            realInicio: '11:15:00',
            realFim: '11:16:00',
            noArDesde: '11:15:00',
            desfecho: 'falhou',
            resultado: 'falhou',
          },
        ],
        gcs: [
          {
            itemId: 'jornal',
            item: 'Jornal "da Manhã"',
            gc: 'gc1',
            previsto: '09:00:05',
            realInicio: '09:00:05',
            realFim: '09:00:13',
            resultado: 'ok',
          },
        ],
        eventos: [],
      });
    });

    it('o texto do resultado de cada desfecho', async () => {
      const servico = await subir(DEPOIS);
      await servico.armar(SEXTA, [
        // Sem sinal e sem reserva: a contingência cobre a janela inteira.
        live('sem-sinal', 'Sem sinal', '08:00:00', '08:30:00', 'KEY-A'),
        // Nada sobra entre o fim da live e o fixo seguinte: o item é pulado.
        gravado('sobra', 'Sobra', 10, null),
        gravado('fixo', 'Fixo', 10, '08:30:00'),
        // Sem sinal, mas com reserva: a reserva entra depois da paciência.
        live('com-reserva', 'Com reserva', '09:00:00', '10:00:00', 'KEY-B', 30),
        // O sinal vem e cai para não voltar: a live acaba antes do limite.
        live('caiu', 'Caiu', '10:30:00', '11:30:00', 'KEY-C'),
      ]);
      await servico.guardarFatos(SEXTA, [
        sinal('KEY-C', true, em(SEXTA, '10:30:00')),
        sinal('KEY-C', false, em(SEXTA, '10:40:00')),
      ]);

      const { body } = await servico.registro(SEXTA);

      expect(body.itens.map((i: any) => [i.itemId, i.desfecho, i.resultado])).toEqual([
        ['sem-sinal', 'semSinal', 'sem sinal (contingência)'],
        ['sobra', 'pulado', 'pulado'],
        ['fixo', 'ok', 'ok'],
        ['com-reserva', 'reserva', 'reserva'],
        ['caiu', 'encerrada', 'encerrada antes do limite'],
      ]);
      // O item que não foi ao ar não tem "no ar desde".
      expect(body.itens[0]).toMatchObject({ noArDesde: null, tipo: 'live' });
      expect(body.itens[1]).toMatchObject({ noArDesde: null, tipo: 'gravado' });
    });

    it('item ainda no ar não aparece', async () => {
      const servico = await subir(iso(SABADO, '09:29:59'));
      await servico.armar(SABADO, [
        gravado('a', 'Primeiro', 30, '09:00:00', [gcDoInicio('gc1')]),
        gravado('b', 'Segundo', 30, null, [gcDoInicio('gc2')]),
      ]);
      const { relogio } = servico.teste;
      const ids = async () => {
        const { body } = await servico.registro(SABADO);
        return { itens: body.itens.map((i: any) => i.itemId), gcs: body.gcs.map((g: any) => g.gc) };
      };

      // Falta 1 s para o Primeiro acabar: ainda está no ar, e o GC dele também só aparece depois.
      expect(await ids()).toEqual({ itens: [], gcs: [] });

      relogio.agora = em(SABADO, '09:30:00');
      expect(await ids()).toEqual({ itens: ['a'], gcs: ['gc1'] });

      // O Segundo está no ar: nem ele nem o GC dele.
      relogio.agora = em(SABADO, '09:45:00');
      expect(await ids()).toEqual({ itens: ['a'], gcs: ['gc1'] });

      relogio.agora = em(SABADO, '10:00:00');
      expect(await ids()).toEqual({ itens: ['a', 'b'], gcs: ['gc1', 'gc2'] });
    });

    it('GC que falhou aparece como falhou', async () => {
      const servico = await subir(DEPOIS);
      await servico.armar(SABADO, [
        // O arquivo falha 10 s depois do começo: o gc1 (5 s a 13 s) é cortado; o gc2 e o gc5 (no fim) nem entram.
        gravado('g', 'Programa G', 45, '12:00:00', [gcDoInicio('gc1'), gcDoFim('gc2'), gcDoFim('gc5')]),
        gravado('jornal', 'Jornal', 30, '13:00:00', [gcDoInicio('gc3'), gcDoInicio('gc4')]),
      ]);
      await servico.guardarFatos(SABADO, [arquivoFalhou('g', em(SABADO, '12:00:10'))]);
      // O aviso do GC que o NTV-GC não atendeu, com a chave que o Avisador usa: `gc:<gc>:<item>`.
      await servico.guardarEvento(
        SABADO,
        em(SABADO, '13:00:05'),
        'aviso',
        '13h00 — GC gc3 não entrou (NTV-GC sem resposta) → Jornal no ar',
        'gc:gc3:jornal',
      );
      // O aviso de um GC que nem entrou no ar: continua `falhou`, não `não foi ao ar`.
      await servico.guardarEvento(
        SABADO,
        em(SABADO, '12:43:00'),
        'aviso',
        '12h43 — GC gc5 não entrou (NTV-GC sem resposta) → Rede Minas no ar',
        'gc:gc5:g',
      );
      // O que não conta: o mesmo GC em outro item, um aviso de outro tipo de falha e o aviso de outra data.
      await servico.guardarEvento(SABADO, em(SABADO, '13:00:06'), 'aviso', 'outro item', 'gc:gc4:outro');
      const preso = `gcPreso:gc4:${em(SABADO, '13:00')}`;
      await servico.guardarEvento(SABADO, em(SABADO, '13:00:07'), 'aviso', 'GC preso', preso);
      await servico.guardarEvento(DOMINGO, em(DOMINGO, '13:00:05'), 'aviso', 'outra data', 'gc:gc4:jornal');

      const { body } = await servico.registro(SABADO);

      expect(body.gcs).toEqual([
        {
          itemId: 'g',
          item: 'Programa G',
          gc: 'gc1',
          previsto: '12:00:05',
          realInicio: '12:00:05',
          realFim: '12:00:10',
          resultado: 'ok',
        },
        {
          itemId: 'g',
          item: 'Programa G',
          gc: 'gc2',
          previsto: '12:43:00',
          realInicio: null,
          realFim: null,
          resultado: 'não foi ao ar',
        },
        {
          itemId: 'g',
          item: 'Programa G',
          gc: 'gc5',
          previsto: '12:43:00',
          realInicio: null,
          realFim: null,
          resultado: 'falhou',
        },
        // O aviso manda, mesmo que o GC tenha chegado a entrar no ar.
        {
          itemId: 'jornal',
          item: 'Jornal',
          gc: 'gc3',
          previsto: '13:00:05',
          realInicio: '13:00:05',
          realFim: '13:00:13',
          resultado: 'falhou',
        },
        {
          itemId: 'jornal',
          item: 'Jornal',
          gc: 'gc4',
          previsto: '13:00:05',
          realInicio: '13:00:05',
          realFim: '13:00:13',
          resultado: 'ok',
        },
      ]);
    });

    it('eventos em ordem, com hora', async () => {
      const servico = await subir(DEPOIS);
      await servico.armar(SABADO, [gravado('a', 'Jornal', 30, '09:00:00')]);
      // Fora de ordem de propósito; o empate em 10:05:00 fica na ordem em que foram registrados.
      await servico.guardarEvento(SABADO, em(SABADO, '10:05:00'), 'manual', '10h05 — operador assumiu o manual');
      await servico.guardarEvento(SABADO, em(SABADO, '08:59:30'), 'armar', 'grade armada');
      await servico.guardarEvento(SABADO, em(SABADO, '10:05:00'), 'retomar', '10h05 — automação retomada pelo relógio');
      await servico.guardarEvento(SABADO, em(SABADO, '09:00:07'), 'aviso', '09h00 — algo aconteceu', 'chave-1');
      await servico.guardarEvento(DOMINGO, em(DOMINGO, '09:00:00'), 'aviso', 'de outra data', 'chave-2');

      const { body } = await servico.registro(SABADO);

      expect(body.eventos).toEqual([
        { em: '08:59:30', tipo: 'armar', texto: 'grade armada' },
        { em: '09:00:07', tipo: 'aviso', texto: '09h00 — algo aconteceu' },
        { em: '10:05:00', tipo: 'manual', texto: '10h05 — operador assumiu o manual' },
        { em: '10:05:00', tipo: 'retomar', texto: '10h05 — automação retomada pelo relógio' },
      ]);
    });

    it('a data em andamento usa os fatos do runtime, mesmo antes de eles chegarem ao banco', async () => {
      const servico = await subir(iso(SABADO, '09:55:00'));
      await servico.armar(SABADO, [live('missa', 'Missa', '10:00:00', '11:00:00', 'KEY-SRT')]);
      await servico.playout.recarregar(SABADO);
      // A gravação do fato fica presa: ele existe só na memória do motor.
      jest.spyOn(servico.fatos, 'insert').mockImplementation(
        () => new Promise((resolver) => presas.push(() => resolver(undefined as never))),
      );

      servico.rt.vmix.agora = servico.rt.gc.agora = em(SABADO, '09:55:00');
      await servico.playout.runtime.ciclo(em(SABADO, '09:55:00'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      servico.rt.sinais.definir('KEY-SRT', true);
      await servico.playout.runtime.lerSinais(em(SABADO, '10:00:00'));
      expect(await servico.fatos.count()).toBe(0);

      servico.teste.relogio.agora = em(SABADO, '11:00:30');
      const { body } = await servico.registro(SABADO);

      expect(body.itens).toEqual([
        expect.objectContaining({
          itemId: 'missa',
          noArDesde: '10:00:00',
          realInicio: '10:00:00',
          realFim: '11:00:00',
          desfecho: 'limite',
        }),
      ]);
    });

    it('a data que o runtime conhece vem dos fatos dele, não dos do banco', async () => {
      const servico = await subir(DEPOIS);
      await servico.armar(SABADO, [live('missa', 'Missa', '10:00:00', '11:00:00', 'KEY-SRT')]);
      await servico.playout.recarregar(SABADO);
      // Um fato que o runtime não viu (só o banco o tem) não entra: o runtime é a fonte da data que ele guarda.
      await servico.guardarFatos(SABADO, [sinal('KEY-SRT', true, em(SABADO, '10:00:00'))]);

      const { body } = await servico.registro(SABADO);

      expect(body.itens).toEqual([expect.objectContaining({ itemId: 'missa', noArDesde: null, desfecho: 'semSinal' })]);
    });

    it('sem grade armada: 404', async () => {
      const servico = await subir(DEPOIS);

      const semGrade = await servico.registro(SABADO);
      expect(semGrade.status).toBe(404);
      expect(semGrade.body).toEqual({ statusCode: 404, message: ['a grade de 12/12 não foi armada'] });

      // O rascunho não vai ao ar: também não tem registro.
      await servico.grades.save({
        data: SEXTA,
        armada: false,
        armadaEm: null,
        itens: [gravado('a', 'Jornal', 30, '09:00:00')].map((item) => ({ ...item, congelado: null })),
        gravacoes: [],
        atualizadoEm: 1,
      });
      const rascunho = await servico.registro(SEXTA);
      expect(rascunho.status).toBe(404);
      expect(rascunho.body).toEqual({ statusCode: 404, message: ['a grade de 11/12 não foi armada'] });
    });

    it('data inválida: 400 com o campo', async () => {
      const servico = await subir(DEPOIS);

      for (const data of ['ontem', '2026-02-30', '2026-12-1']) {
        const resposta = await servico.registro(data);
        expect(resposta.status).toBe(400);
        expect(resposta.body).toEqual({ statusCode: 400, message: [expect.stringMatching(/^data: /)] });
      }
    });

    it('grade armada que o motor não consegue ler: 500, sem detalhe na resposta', async () => {
      const servico = await subir(DEPOIS);
      // Armada, mas sem o que o armar congela: o motor não a lê.
      await servico.armar(SABADO, [{ ...gravado('a', 'Jornal', 30, '09:00:00'), congelado: null }]);

      const resposta = await servico.registro(SABADO);

      expect(resposta.status).toBe(500);
      expect(resposta.body).toEqual(ERRO_INTERNO);
    });

    it('o 500 vira um erroNoServico na central, com a rota do Express e não o caminho', async () => {
      const central = new CentralFalsa();
      const servico = await subir(DEPOIS, central);
      await servico.armar(SABADO, [{ ...gravado('a', 'Jornal', 30, '09:00:00'), congelado: null }]);

      const resposta = await servico.registro(SABADO);

      expect(resposta.status).toBe(500);
      expect(resposta.body).toEqual(ERRO_INTERNO);
      expect(central.falhas).toEqual([
        {
          tipo: 'erroNoServico',
          agrupamento: expect.stringMatching(/^\w+:GET \/api\/registro\/:data$/),
          detalhe: expect.any(String),
          contexto: { metodo: 'GET', rota: '/api/registro/:data', status: 500 },
        },
      ]);
      expect(JSON.stringify(central.falhas)).not.toContain(SABADO); // a data da URL não vai: só a rota
    });

    it('o mesmo 500 repetido: um relato; passados 10 min no relógio do serviço, outro', async () => {
      const central = new CentralFalsa();
      const servico = await subir(DEPOIS, central);
      await servico.armar(SABADO, [{ ...gravado('a', 'Jornal', 30, '09:00:00'), congelado: null }]);

      for (let i = 0; i < 3; i++) {
        expect((await servico.registro(SABADO)).status).toBe(500);
        servico.teste.relogio.avancar(5_000);
      }
      expect(central.falhas).toHaveLength(1);

      servico.teste.relogio.avancar(600_000);
      expect((await servico.registro(SABADO)).status).toBe(500);
      expect(central.falhas).toHaveLength(2);
    });

    it('o 404 e o 400 do registro não relatam', async () => {
      const central = new CentralFalsa();
      const servico = await subir(DEPOIS, central);

      expect((await servico.registro(SABADO)).status).toBe(404);
      expect((await servico.registro('ontem')).status).toBe(400);

      expect(central.falhas).toEqual([]);
    });
  });

  describe('GET /api/registro/:data/csv', () => {
    it('baixa o registro em CSV, com o nome do arquivo na data', async () => {
      const servico = await sabadoDeDomingo();

      const resposta = await servico.teste.http.get(`/api/registro/${SABADO}/csv`);

      expect(resposta.status).toBe(200);
      expect(resposta.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(resposta.headers['content-disposition']).toBe('attachment; filename="registro-2026-12-12.csv"');
      expect(resposta.text).toBe(
        BOM +
          'tipo;nome;previsto início;previsto fim;real início;real fim;no ar desde;resultado\r\n' +
          'item;"Jornal ""da Manhã""";09:00:00;09:30:00;09:00:00;09:30:00;09:00:00;ok\r\n' +
          'item;Missa;10:00:00;11:00:00;10:00:00;11:00:00;10:02:00;ok (limite)\r\n' +
          'item;Documentário;11:00:00;11:15:00;11:00:00;11:15:00;11:00:00;cortado pelo fixo\r\n' +
          'item;Boletim;11:15:00;11:30:00;11:15:00;11:16:00;11:15:00;falhou\r\n' +
          'gc;"Jornal ""da Manhã"" — GC gc1";09:00:05;;09:00:05;09:00:13;;ok\r\n',
      );
    });

    it('item que não foi ao ar e GC que não entrou saem com os campos vazios', async () => {
      const servico = await subir(DEPOIS);
      await servico.armar(SABADO, [
        live('missa', 'Missa', '10:00:00', '11:00:00', 'KEY-SRT'),
        gravado('g', 'Programa G', 45, '12:00:00', [gcDoFim('gc2')]),
      ]);
      await servico.guardarFatos(SABADO, [arquivoFalhou('g', em(SABADO, '12:00:10'))]);

      const { text } = await servico.teste.http.get(`/api/registro/${SABADO}/csv`);

      expect(text).toBe(
        BOM +
          'tipo;nome;previsto início;previsto fim;real início;real fim;no ar desde;resultado\r\n' +
          'item;Missa;10:00:00;11:00:00;10:00:00;11:00:00;;sem sinal (contingência)\r\n' +
          'item;Programa G;12:00:00;12:45:00;12:00:00;12:00:10;12:00:00;falhou\r\n' +
          'gc;Programa G — GC gc2;12:43:00;;;;;não foi ao ar\r\n',
      );
    });

    it('sem grade armada: o mesmo 404 em JSON; data inválida: 400', async () => {
      const servico = await subir(DEPOIS);

      const semGrade = await servico.teste.http.get(`/api/registro/${SABADO}/csv`);
      expect(semGrade.status).toBe(404);
      expect(semGrade.headers['content-type']).toMatch(/^application\/json/);
      expect(semGrade.headers['content-disposition']).toBeUndefined();
      expect(semGrade.body).toEqual({ statusCode: 404, message: ['a grade de 12/12 não foi armada'] });

      const invalida = await servico.teste.http.get('/api/registro/ontem/csv');
      expect(invalida.status).toBe(400);
      expect(invalida.body).toEqual({ statusCode: 400, message: [expect.stringMatching(/^data: /)] });
    });
  });
});
