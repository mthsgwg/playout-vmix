import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CentralDeAvisos } from '../adaptadores/central-de-avisos';
import { CentralFalsa } from '../adaptadores/testes/central-falsa';
import { GradeEntidade } from '../grades/grade.entity';
import { ModeloEntidade } from '../grades/modelo.entity';
import { paraGradeDoMotor } from '../grades/para-o-motor';
import { ItemDia } from '../grades/tipos';
import { Episodio } from '../midia/episodio';
import { AcaoGc, Fato, Instante, planoNominal } from '../motor';
import { esvaziar } from '../motor/testes/portas-falsas';
import { h } from '../motor/testes/tempo';
import { ConfigPlayout, lerConfig } from '../runtime/config';
import { DependenciasRuntime } from '../runtime/runtime';
import { EstadoDoVigia } from '../runtime/vigia-do-vmix';
import { criarApp } from '../servico/app';
import { DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { Evento, TipoEvento } from '../servico/evento.entity';
import { EventosService } from '../servico/eventos.service';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { criarRuntimeDeTeste, RuntimeDeTeste } from '../servico/testes/runtime-de-teste';
import { FatoSalvo } from './fato.entity';
import { PlayoutService } from './playout.service';

const SEXTA = '2026-12-11';
const SABADO = '2026-12-12';
const DOMINGO = '2026-12-13';
/** Um horário do sábado. */
const t = (hora: string): Instante => h(`${SABADO} ${hora}`);
const iso = (data: string, hora: string): string => `${data}T${hora}-03:00`;

const episodio = (caminho: string, minutos: number): Episodio => ({
  caminho,
  modificadoEm: Date.parse('2026-12-10T10:00:00-03:00'),
  tamanho: 1000,
  duracaoMs: minutos * 60_000,
});

const gravadoArmado = (id: string, nome: string, minutos: number, horario: string | null): ItemDia => ({
  id,
  nome,
  tipo: 'gravado',
  inicio: horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario },
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
  origem: { tipo: 'arquivo', caminho: `D:\\${id}.mp4` },
  congelado: { tipo: 'gravado', arquivo: episodio(`D:\\${id}.mp4`, minutos) },
});

/** A Missa ao vivo (input `KEY-SRT` no vMix), com reserva e gravação. */
const missa = (inicio = '10:00:00', limite = '11:00:00'): ItemDia => ({
  id: 'missa',
  nome: 'Missa',
  tipo: 'live',
  inicio: { tipo: 'fixo', horario: inicio },
  transicao: { tipo: 'corte' },
  gravar: true,
  gcs: [],
  input: 'SRT Missa',
  limite,
  reserva: { tipo: 'arquivo', caminho: 'D:\\reserva.mp4' },
  congelado: { tipo: 'live', inputKey: 'KEY-SRT', reserva: episodio('D:\\reserva.mp4', 30) },
});

const noAr = (chamadas: string[]): string[] => chamadas.filter((c) => c.includes(' noAr '));

/** Um serviço rodando, com o runtime de teste: os laços desligados, o teste dá os ciclos e as leituras. */
interface Servico {
  teste: AppDeTeste;
  playout: PlayoutService;
  rt: RuntimeDeTeste;
  /** Acerta o relógio das portas falsas e dá um ciclo do runtime. */
  ciclo(agora: Instante): Promise<void>;
  ler(agora: Instante): Promise<void>;
  grades: Repository<GradeEntidade>;
  fatos: Repository<FatoSalvo>;
  eventos: Repository<Evento>;
}

describe('no ar (o runtime dentro do serviço)', () => {
  let pasta: string;
  let banco: string;
  const abertos: AppDeTeste[] = [];

  beforeEach(async () => {
    pasta = await mkdtemp(join(tmpdir(), 'no-ar-'));
    banco = join(pasta, 'playout.sqlite');
  });

  afterEach(async () => {
    for (const aberto of abertos.splice(0)) await aberto.fechar().catch(() => undefined);
    await rm(pasta, { recursive: true, force: true });
  });

  async function subir(
    agora: string,
    opcoes: {
      dependencias?: Partial<DependenciasServico>;
      config?: Partial<ConfigPlayout>;
      vigia?: DependenciasRuntime['vigia'];
    } = {},
  ): Promise<Servico> {
    const rt = criarRuntimeDeTeste({ vigia: opcoes.vigia });
    const teste = await criarAppDeTeste({
      agora,
      banco,
      config: opcoes.config,
      dependencias: { criarRuntime: rt.criarRuntime, avisos: rt.avisos, ...opcoes.dependencias },
    });
    abertos.push(teste);
    const playout = teste.app.get(PlayoutService);
    return {
      teste,
      playout,
      rt,
      async ciclo(instante) {
        rt.vmix.agora = instante;
        rt.gc.agora = instante;
        await playout.runtime.ciclo(instante);
      },
      ler: (instante) => playout.runtime.lerSinais(instante),
      grades: teste.app.get(getRepositoryToken(GradeEntidade)),
      fatos: teste.app.get(getRepositoryToken(FatoSalvo)),
      eventos: teste.app.get(getRepositoryToken(Evento)),
    };
  }

  /** Fecha o serviço como o processo fecharia (sem esperar as gravações antes: `fechar` precisa esperá-las). */
  async function fechar(servico: Servico): Promise<void> {
    abertos.splice(abertos.indexOf(servico.teste), 1);
    await servico.teste.fechar();
  }

  /** Grava a grade armada direto no banco (armar é da Tarefa 9) e avisa o serviço, como o armar fará. */
  async function armar(servico: Servico, data: string, itens: ItemDia[]): Promise<void> {
    await servico.grades.save({ data, armada: true, armadaEm: 1, itens, gravacoes: [], atualizadoEm: 1 });
    await servico.playout.recarregar(data);
  }

  const avisosGuardados = (servico: Servico) =>
    servico.eventos.find({ where: { tipo: 'aviso' }, order: { id: 'ASC' } });

  /** A Missa no ar às 10:00 com sinal, e o vMix sem gravar (o aviso da gravação sai). */
  async function missaNoAr(servico: Servico): Promise<void> {
    servico.rt.vmix.falharGravacao();
    await servico.ciclo(t('09:55'));
    expect(servico.playout.dataEmAndamento).toBe(SABADO);
    servico.rt.sinais.definir('KEY-SRT', true);
    await servico.ler(t('10:00'));
    await servico.ciclo(t('10:00'));
    expect(noAr(servico.rt.vmix.chamadas)).toEqual(['10:00:00 noAr srt:KEY-SRT corte pos:0']);
  }

  it('fatos e avisos vão para o banco com a data', async () => {
    const linhas: string[] = [];
    // A configuração instalada antes da central de avisos, com o token e a URL do monitor ainda nos campos velhos.
    const [token, chatId, url] = ['123456:TOKEN-SECRETO', '-100987654', 'https://monitor.exemplo/pulso/CHAVE-SECRETA'];
    const servico = await subir(iso(SABADO, '09:55:00'), {
      config: lerConfig({
        vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } },
        telegram: { token, chatId },
        sinalDeVida: { url },
      }),
      dependencias: { log: { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) } },
    });
    await armar(servico, SABADO, [missa()]);
    await missaNoAr(servico);
    await servico.playout.esperarGravacoes();

    expect(await servico.fatos.find({ order: { id: 'ASC' } })).toEqual([
      { id: 1, data: SABADO, fato: { tipo: 'sinal', input: 'KEY-SRT', presente: true, em: t('10:00') } },
    ]);
    const avisos = servico.rt.avisos.avisos;
    expect(avisos.map((a) => a.chave)).toEqual([`gravacao:${t('10:00')}`]);
    expect(await avisosGuardados(servico)).toEqual(
      avisos.map((a, i) => ({ id: i + 1, data: SABADO, em: a.em, tipo: 'aviso', chave: a.chave, texto: a.texto })),
    );
    expect(avisos[0].texto).toBe('10h00 — gravação não respondeu → Missa no ar');

    // Nada do que foi guardado, escrito no log ou respondido repete um segredo da configuração.
    const resposta = await servico.teste.http.get('/api/no-ar');
    const eventos = await servico.eventos.find();
    const tudo = JSON.stringify([linhas, eventos, resposta.body]);
    for (const segredo of [token, chatId, url]) expect(tudo).not.toContain(segredo);
  });

  it('serviço que reinicia no meio da live: segue a live, sem reserva nem aviso repetido', async () => {
    const primeiro = await subir(iso(SABADO, '09:55:00'));
    await armar(primeiro, SABADO, [missa()]);
    await missaNoAr(primeiro);
    const emitidas = primeiro.rt.avisos.avisos.map((a) => a.chave);
    expect(emitidas).toHaveLength(1);
    // Sem esperar as gravações: o `fechar` espera a fila antes de o banco fechar.
    await fechar(primeiro);

    const segundo = await subir(iso(SABADO, '10:30:00'));
    // O vMix segue sem gravar: sem as sementes, o mesmo aviso sairia de novo.
    segundo.rt.vmix.falharGravacao();
    segundo.rt.sinais.definir('KEY-SRT', true);
    await segundo.ciclo(t('10:30'));
    expect(segundo.playout.dataEmAndamento).toBe(SABADO);
    await segundo.ler(t('10:30'));
    await segundo.ciclo(t('10:30') + 250);
    await segundo.ciclo(t('10:31'));

    // Só a live vai ao ar: nem a reserva, nem a contingência.
    expect(noAr(segundo.rt.vmix.chamadas)).toEqual(['10:30:00 noAr srt:KEY-SRT corte pos:0']);
    expect(segundo.rt.avisos.avisos.filter((a) => emitidas.includes(a.chave))).toEqual([]);

    // O sinal que o detector repete não é fato novo, e as sementes não voltam ao banco: nenhuma linha repetida.
    await segundo.playout.esperarGravacoes();
    expect(await segundo.fatos.find({ order: { id: 'ASC' } })).toEqual([
      { id: 1, data: SABADO, fato: { tipo: 'sinal', input: 'KEY-SRT', presente: true, em: t('10:00') } },
    ]);
    expect((await avisosGuardados(segundo)).map((e) => e.chave)).toEqual(emitidas);
  });

  it('reinício no meio da live: o registro da data junta os fatos das duas rodadas, sem repetir nem perder', async () => {
    // A Abertura às 10:00 e a Missa (sem reserva) das 10:30 até o limite das 11:30.
    const missaSemReserva: ItemDia = {
      id: 'missa',
      nome: 'Missa',
      tipo: 'live',
      inicio: { tipo: 'fixo', horario: '10:30:00' },
      transicao: { tipo: 'corte' },
      gravar: false,
      gcs: [],
      input: 'SRT Missa',
      limite: '11:30:00',
      reserva: null,
      congelado: { tipo: 'live', inputKey: 'KEY-SRT', reserva: null },
    };
    const sinal = (presente: boolean, hora: string) => ({ tipo: 'sinal', input: 'KEY-SRT', presente, em: t(hora) });

    // Primeira rodada: a Abertura vai ao ar e a Missa entra com o sinal às 10:30.
    const primeiro = await subir(iso(SABADO, '09:55:00'));
    await armar(primeiro, SABADO, [gravadoArmado('abertura', 'Abertura', 30, '10:00:00'), missaSemReserva]);
    await primeiro.ciclo(t('09:55'));
    await primeiro.ciclo(t('10:00'));
    primeiro.rt.sinais.definir('KEY-SRT', true);
    await primeiro.ler(t('10:30'));
    await primeiro.ciclo(t('10:30'));
    await primeiro.ciclo(t('10:40'));
    expect(noAr(primeiro.rt.vmix.chamadas).at(-1)).toBe('10:30:00 noAr srt:KEY-SRT corte pos:0');
    await fechar(primeiro);

    // Segunda rodada, no meio da live: ela segue no ar e cai de vez às 11:10 (encerra 1 min depois, sem voltar).
    const segundo = await subir(iso(SABADO, '10:50:00'));
    segundo.rt.sinais.definir('KEY-SRT', true);
    await segundo.ciclo(t('10:50'));
    await segundo.ler(t('10:50'));
    await segundo.ciclo(t('10:50') + 250);
    segundo.rt.sinais.definir('KEY-SRT', false);
    await segundo.ler(t('11:10'));
    for (const hora of ['11:10', '11:10:15', '11:11', '11:11:01', '11:12']) await segundo.ciclo(t(hora));
    expect(segundo.playout.dataEmAndamento).toBeNull();
    await segundo.playout.esperarGravacoes();

    // Um fato de cada rodada, uma vez cada, no banco e no que o registro lê.
    const esperados = [sinal(true, '10:30'), sinal(false, '11:10')];
    expect((await segundo.fatos.find({ order: { id: 'ASC' } })).map((linha) => linha.fato)).toEqual(esperados);
    expect(await segundo.playout.fatosDaData(SABADO)).toEqual(esperados);

    segundo.teste.relogio.agora = t('12:00');
    const registro = await segundo.teste.http.get(`/api/registro/${SABADO}`);
    expect(registro.status).toBe(200);
    expect(registro.body.itens).toEqual([
      {
        itemId: 'abertura',
        nome: 'Abertura',
        tipo: 'gravado',
        previstoInicio: '10:00:00',
        previstoFim: '10:30:00',
        realInicio: '10:00:00',
        realFim: '10:30:00',
        noArDesde: '10:00:00',
        desfecho: 'ok',
        resultado: 'ok',
      },
      {
        // Entrou com o sinal da primeira rodada e acabou com a queda da segunda.
        itemId: 'missa',
        nome: 'Missa',
        tipo: 'live',
        previstoInicio: '10:30:00',
        previstoFim: '11:30:00',
        realInicio: '10:30:00',
        realFim: '11:11:00',
        noArDesde: '10:30:00',
        desfecho: 'encerrada',
        resultado: 'encerrada antes do limite',
      },
    ]);
    const chaves = (await segundo.eventos.find()).flatMap((e) => (e.chave === null ? [] : [e.chave]));
    expect(new Set(chaves).size).toBe(chaves.length);
  });

  it('manual guarda e sobrevive ao reinício', async () => {
    const itens = [gravadoArmado('abertura', 'Abertura', 30, '10:00:00'), gravadoArmado('jornal', 'Jornal', 30, null)];
    const primeiro = await subir(iso(SABADO, '09:55:00'));
    await armar(primeiro, SABADO, itens);
    await primeiro.ciclo(t('09:55'));
    primeiro.teste.relogio.avancar(5 * 60_000);

    const assumir = await primeiro.teste.http.post('/api/no-ar/assumir-manual').send({});
    expect(assumir.status).toBe(200);
    expect(assumir.body).toMatchObject({
      agora: t('10:00'),
      data: SABADO,
      manual: true,
      atual: { itemId: 'abertura' },
    });
    const antes = primeiro.rt.vmix.chamadas.length;
    await primeiro.ciclo(t('10:00'));
    expect(primeiro.rt.vmix.chamadas.slice(antes)).toEqual([]);
    await fechar(primeiro);

    const segundo = await subir(iso(SABADO, '10:10:00'));
    await segundo.ciclo(t('10:10'));
    await segundo.ciclo(t('10:10') + 250);
    expect(segundo.playout.runtime.motor?.manual).toBe(true);
    expect(segundo.rt.vmix.chamadas).toEqual([]);
    expect((await segundo.teste.http.get('/api/no-ar')).body).toMatchObject({ data: SABADO, manual: true });

    const retomar = await segundo.teste.http.post('/api/no-ar/retomar').send({});
    expect(retomar.status).toBe(200);
    expect(retomar.body).toMatchObject({ data: SABADO, manual: false });
    await segundo.ciclo(t('10:11'));
    expect(noAr(segundo.rt.vmix.chamadas)).toEqual(['10:11:00 noAr carregado:abertura:item corte pos:660000']);

    const eventos = await segundo.eventos.find({ order: { id: 'ASC' } });
    expect(eventos.map((e) => ({ data: e.data, tipo: e.tipo, texto: e.texto }))).toEqual([
      { data: SABADO, tipo: 'manual', texto: '10h00 — operador assumiu o manual' },
      { data: SABADO, tipo: 'retomar', texto: '10h10 — automação retomada pelo relógio' },
    ]);
    await fechar(segundo);

    // O último manual/retomar da data vale: retomado, o motor do terceiro nasce no automático.
    const terceiro = await subir(iso(SABADO, '10:15:00'));
    await terceiro.ciclo(t('10:15'));
    expect(terceiro.playout.runtime.motor?.manual).toBe(false);
  });

  it('retomar: o motor refaz o ar pelo relógio e varre os órfãos que o operador deixou', async () => {
    const servico = await subir(iso(SABADO, '09:55:00'));
    await armar(servico, SABADO, [gravadoArmado('abertura', 'Abertura', 30, '10:00:00')]);
    await servico.ciclo(t('09:55'));
    await servico.ciclo(t('10:00'));
    servico.teste.relogio.avancar(5 * 60_000);
    expect((await servico.teste.http.post('/api/no-ar/assumir-manual').send({})).status).toBe(200);
    await servico.ciclo(t('10:02'));

    servico.teste.relogio.avancar(3 * 60_000);
    const antes = servico.rt.vmix.chamadas.length;
    expect((await servico.teste.http.post('/api/no-ar/retomar').send({})).status).toBe(200);
    await servico.ciclo(t('10:03'));
    await esvaziar();
    // A abertura volta ao ar na posição do relógio, e o que o operador carregou no manual é varrido depois.
    const depois = servico.rt.vmix.chamadas.slice(antes);
    expect(depois).toContain('10:03:00 noAr carregado:abertura:item corte pos:180000');
    expect(depois.at(-1)).toBe('10:03:00 removerOrfaos');
  });

  it('aplicar fora do ar troca a grade da memória do runtime e mantém os fatos da data', async () => {
    const primeiro = await subir(iso(SABADO, '09:55:00'));
    await armar(primeiro, SABADO, [missa()]);
    await missaNoAr(primeiro);
    await fechar(primeiro);

    // Reiniciado, antes do primeiro ciclo: nenhum motor ainda, e os fatos da Missa voltaram do banco.
    const segundo = await subir(iso(SABADO, '10:30:00'));
    expect(segundo.playout.dataEmAndamento).toBeNull();
    const fatos = segundo.playout.fatosDe(SABADO);
    expect(fatos).toHaveLength(1);

    const editada = paraGradeDoMotor({
      data: SABADO,
      armada: true,
      armadaEm: 1,
      itens: [missa('10:00:00', '11:30:00')],
      gravacoes: [],
    });
    segundo.playout.aplicar(SABADO, editada, t('10:30'));
    expect(segundo.playout.fatosDe(SABADO)).toEqual(fatos);

    // O motor que nasce agora nasce da grade editada, com os fatos: a Missa segue no ar, sem a reserva.
    segundo.rt.sinais.definir('KEY-SRT', true);
    await segundo.ciclo(t('10:30'));
    expect(segundo.playout.runtime.motor?.grade).toEqual(editada);
    await segundo.ler(t('10:30'));
    await segundo.ciclo(t('10:30') + 250);
    expect(noAr(segundo.rt.vmix.chamadas)).toEqual(['10:30:00 noAr srt:KEY-SRT corte pos:0']);
  });

  it('assumir e retomar respondem o mesmo que o GET /api/no-ar', async () => {
    const servico = await subir(iso(SABADO, '09:55:00'));
    await armar(servico, SABADO, [gravadoArmado('abertura', 'Abertura', 30, '10:00:00')]);
    await servico.ciclo(t('09:55'));
    await servico.ciclo(t('10:00'));
    servico.teste.relogio.avancar(5 * 60_000);

    for (const rota of ['/api/no-ar/assumir-manual', '/api/no-ar/retomar']) {
      const res = await servico.teste.http.post(rota).send({});
      expect(res.status).toBe(200);
      expect(res.body).toEqual((await servico.teste.http.get('/api/no-ar')).body);
    }
  });

  it('manual e retomar que não gravam: 500 dizendo o que um reinício faria, e o modo vale assim mesmo', async () => {
    const linhas: string[] = [];
    const servico = await subir(iso(SABADO, '09:55:00'), {
      dependencias: { log: { info: (m) => linhas.push(`info: ${m}`), erro: (m) => linhas.push(`erro: ${m}`) } },
    });
    await armar(servico, SABADO, [gravadoArmado('abertura', 'Abertura', 30, '10:00:00')]);
    await servico.ciclo(t('09:55'));
    await servico.ciclo(t('10:00'));
    servico.teste.relogio.avancar(5 * 60_000);
    const registrar = jest.spyOn(servico.teste.app.get(EventosService), 'registrar');
    const discoCheio = (tipo: string) =>
      `erro: Grade de ${SABADO}: falha ao guardar o evento ${tipo} no banco (SQLITE_FULL: database or disk is full)`;
    const noArAgora = async () => (await servico.teste.http.get('/api/no-ar')).body;

    registrar.mockRejectedValueOnce(new Error('SQLITE_FULL: database or disk is full'));
    const assumir = await servico.teste.http.post('/api/no-ar/assumir-manual').send({});
    expect(assumir.status).toBe(500);
    expect(assumir.body).toEqual({
      statusCode: 500,
      message: ['o manual vale agora, mas não foi gravado: se o serviço reiniciar, ele volta ao automático'],
    });
    expect(await noArAgora()).toMatchObject({ data: SABADO, manual: true });
    expect(servico.playout.runtime.motor?.manual).toBe(true);
    expect(linhas).toEqual([discoCheio('manual')]);

    registrar.mockRejectedValueOnce(new Error('SQLITE_FULL: database or disk is full'));
    const retomar = await servico.teste.http.post('/api/no-ar/retomar').send({});
    expect(retomar.status).toBe(500);
    expect(retomar.body).toEqual({
      statusCode: 500,
      message: [
        'a automação foi retomada agora, mas isso não foi gravado: se o serviço reiniciar, ele volta ao manual',
      ],
    });
    expect(await noArAgora()).toMatchObject({ data: SABADO, manual: false });
    expect(linhas).toEqual([discoCheio('manual'), discoCheio('retomar')]);
    expect(await servico.eventos.find()).toEqual([]);
  });

  it('assumir e retomar repetidos não mexem no ar nem gravam outro evento', async () => {
    const servico = await subir(iso(SABADO, '09:55:00'));
    await armar(servico, SABADO, [gravadoArmado('abertura', 'Abertura', 30, '10:00:00')]);
    await servico.ciclo(t('09:55'));
    await servico.ciclo(t('10:00'));
    servico.teste.relogio.avancar(5 * 60_000);

    expect((await servico.teste.http.post('/api/no-ar/assumir-manual').send({})).status).toBe(200);
    const assumirDeNovo = await servico.teste.http.post('/api/no-ar/assumir-manual').send({});
    expect(assumirDeNovo.status).toBe(200);
    expect(assumirDeNovo.body).toMatchObject({ data: SABADO, manual: true });

    servico.teste.relogio.avancar(60_000);
    expect((await servico.teste.http.post('/api/no-ar/retomar').send({})).status).toBe(200);
    await servico.ciclo(t('10:01'));
    await esvaziar();

    // Já no automático: o segundo retomar não refaz o ar nem varre os órfãos.
    const marcar = jest.spyOn(servico.playout.runtime, 'marcarEstadoDesconhecido');
    const antes = servico.rt.vmix.chamadas.length;
    const retomarDeNovo = await servico.teste.http.post('/api/no-ar/retomar').send({});
    expect(retomarDeNovo.status).toBe(200);
    expect(retomarDeNovo.body).toMatchObject({ data: SABADO, manual: false });
    await servico.ciclo(t('10:01') + 250);
    await esvaziar();
    expect(marcar).not.toHaveBeenCalled();
    expect(servico.rt.vmix.chamadas.slice(antes)).toEqual([]);

    await servico.playout.esperarGravacoes();
    expect((await servico.eventos.find({ order: { id: 'ASC' } })).map((e) => e.texto)).toEqual([
      '10h00 — operador assumiu o manual',
      '10h01 — automação retomada pelo relógio',
    ]);
  });

  it('na partida, o manual vem do último manual/retomar gravado (pela ordem de gravação, não pelo "em")', async () => {
    const itens = [gravadoArmado('abertura', 'Abertura', 30, '10:00:00')];
    const evento = (tipo: 'manual' | 'retomar', em: Instante) => ({ data: SABADO, em, tipo, chave: null, texto: tipo });
    const primeiro = await subir(iso(SABADO, '09:00:00'));
    await armar(primeiro, SABADO, itens);
    // O mesmo "em": vale o gravado por último.
    await primeiro.eventos.insert([evento('manual', t('10:00')), evento('retomar', t('10:00'))]);
    await fechar(primeiro);

    const segundo = await subir(iso(SABADO, '10:05:00'));
    await segundo.ciclo(t('10:05'));
    expect(segundo.playout.runtime.motor?.manual).toBe(false);
    // Um "em" menor gravado depois (o relógio da máquina voltou): ainda vale o gravado por último.
    await segundo.eventos.insert(evento('manual', t('09:59')));
    await fechar(segundo);

    const terceiro = await subir(iso(SABADO, '10:10:00'));
    await terceiro.ciclo(t('10:10'));
    expect(terceiro.playout.runtime.motor?.manual).toBe(true);
  });

  describe('trechos: a grade continuada depois que terminou', () => {
    const show = () => gravadoArmado('show', 'Show', 30, '16:00:00');
    /** A grade do sábado com a Missa da manhã e o Show das 16h00, aberto por uma continuação às 15h20. */
    async function continuada(servico: Servico): Promise<void> {
      await servico.grades.save({
        data: SABADO,
        armada: true,
        armadaEm: 1,
        itens: [missa(), show()],
        gravacoes: [],
        trechos: [{ primeiroItemId: 'show', abertoEm: t('15:20') }],
        atualizadoEm: 1,
      });
      await servico.playout.recarregar(SABADO);
    }
    const sementesNaMemoria = (servico: Servico) => servico.playout['gradesNoAr'].sementes(SABADO);

    it('sementes do banco depois de continuar: automático, e o resumo de antes da continuação não conta', async () => {
      const servico = await subir(iso(SABADO, '15:30:00'));
      const resumo = `resumo:${SABADO}`;
      const evento = (tipo: TipoEvento, em: Instante, chave: string | null = null) => ({
        data: SABADO,
        em,
        tipo,
        chave,
        texto: tipo,
      });
      await servico.eventos.insert([
        evento('manual', t('10:05')),
        evento('aviso', t('10:00'), `gravacao:${t('10:00')}`),
        evento('aviso', t('11:00'), resumo),
        evento('continuar', t('15:20')),
      ]);
      await continuada(servico);
      expect(sementesNaMemoria(servico)).toEqual({
        fatos: [],
        avisosEmitidos: [`gravacao:${t('10:00')}`],
        manual: false,
      });

      // O resumo do trecho novo, gravado depois da continuação, conta; e um manual depois dela também.
      await servico.eventos.insert([evento('aviso', t('16:30'), resumo), evento('manual', t('16:31'))]);
      await servico.playout.recarregar(SABADO);
      expect(sementesNaMemoria(servico)).toEqual({
        fatos: [],
        avisosEmitidos: [`gravacao:${t('10:00')}`, resumo],
        manual: true,
      });
    });

    it('sementes do banco: o desfazer tira a última continuação, e o manual e o resumo de antes voltam', async () => {
      const servico = await subir(iso(SABADO, '17:30:00'));
      const resumo = `resumo:${SABADO}`;
      const evento = (tipo: TipoEvento, em: Instante, chave: string | null = null) => ({
        data: SABADO,
        em,
        tipo,
        chave,
        texto: tipo,
      });
      const desfeita = (em: Instante) => evento('continuar', em, 'continuar:desfeita');
      // A manhã terminou no manual e mandou o resumo; a continuação das 15h20 foi desfeita às 15h30.
      await servico.eventos.insert([
        evento('manual', t('10:05')),
        evento('aviso', t('11:00'), resumo),
        evento('continuar', t('15:20')),
        desfeita(t('15:30')),
      ]);
      await continuada(servico);
      expect(sementesNaMemoria(servico)).toEqual({ fatos: [], avisosEmitidos: [resumo], manual: true });

      // Continuada às 15h40 (o trecho dela mandou o resumo às 16h30) e de novo às 17h00, e esta desfeita: vale a das
      // 15h40, que tira o manual da manhã e o resumo dela, mas não o do trecho dela.
      await servico.eventos.insert([
        evento('continuar', t('15:40')),
        evento('aviso', t('16:30'), resumo),
        evento('continuar', t('17:00')),
        desfeita(t('17:05')),
      ]);
      await servico.playout.recarregar(SABADO);
      expect(sementesNaMemoria(servico)).toEqual({ fatos: [], avisosEmitidos: [resumo], manual: false });

      // Desfeita também a das 15h40: a manhã volta inteira, com o manual e o resumo dela.
      await servico.eventos.insert(desfeita(t('17:10')));
      await servico.playout.recarregar(SABADO);
      expect(sementesNaMemoria(servico)).toEqual({ fatos: [], avisosEmitidos: [resumo, resumo], manual: true });
    });

    it('abrirTrecho começa no automático e sem o resumo emitido', async () => {
      const servico = await subir(iso(SABADO, '09:55:00'));
      await armar(servico, SABADO, [gravadoArmado('abertura', 'Abertura', 30, '10:00:00')]);
      await servico.ciclo(t('09:55'));
      await servico.ciclo(t('10:00'));
      servico.teste.relogio.agora = t('10:05');
      await servico.teste.http.post('/api/no-ar/assumir-manual').send({}).expect(200);
      // O fim da grade em manual: o resumo sai, e o motor segue vivo (no manual ele não fecha o ar).
      await servico.ciclo(t('10:30'));
      expect(servico.rt.avisos.avisos.map((a) => a.chave)).toEqual([`resumo:${SABADO}`]);
      expect(servico.playout.encerrou(SABADO)).toBe(false);
      expect(servico.playout.encerrarNoManual(SABADO)).toBe(true);
      expect(servico.playout.dataEmAndamento).toBeNull();
      expect(servico.playout.encerrou(SABADO)).toBe(true);
      expect(servico.playout.manualDesde(SABADO)).toBe(t('10:05'));

      const trecho = paraGradeDoMotor({ data: SABADO, armada: true, armadaEm: 1, itens: [show()], gravacoes: [] });
      servico.playout.abrirTrecho(SABADO, trecho);
      expect(servico.playout.encerrou(SABADO)).toBe(false);
      expect(servico.playout.manualDesde(SABADO)).toBeNull();
      expect(sementesNaMemoria(servico)).toEqual({ fatos: [], avisosEmitidos: [], manual: false });

      // A data volta para antes, e depois para o preparo do trecho novo.
      const fase = async () => (await servico.teste.http.get('/api/no-ar').expect(200)).body.fase;
      servico.teste.relogio.agora = t('15:20');
      expect(await fase()).toBe('antes');
      servico.teste.relogio.agora = t('15:55');
      expect(await fase()).toBe('preparo');

      await servico.ciclo(t('15:55'));
      expect(servico.playout.runtime.motor?.grade).toEqual(trecho);
      expect(servico.playout.runtime.motor?.manual).toBe(false);
      await servico.ciclo(t('16:00'));
      expect(noAr(servico.rt.vmix.chamadas).at(-1)).toBe('16:00:00 noAr carregado:show:item corte pos:0');
      // O trecho novo manda o seu resumo e encerra.
      await servico.ciclo(t('16:30'));
      expect(servico.playout.dataEmAndamento).toBeNull();
      expect(servico.playout.encerrou(SABADO)).toBe(true);
      expect(servico.rt.avisos.avisos.map((a) => a.chave)).toEqual([`resumo:${SABADO}`, `resumo:${SABADO}`]);
      expect(servico.rt.avisos.avisos[1].texto).toBe('16h30 — fim da grade de 12/12: 1 item, 1 ok, 0 com ocorrência');
    });

    it('encerrarNoManual fora do manual não fecha nada', async () => {
      const servico = await subir(iso(SABADO, '09:55:00'));
      await armar(servico, SABADO, [gravadoArmado('abertura', 'Abertura', 30, '10:00:00')]);
      expect(servico.playout.encerrarNoManual(SABADO)).toBe(false);
      await servico.ciclo(t('09:55'));
      expect(servico.playout.encerrarNoManual(SABADO)).toBe(false);
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      expect(servico.playout.encerrou(SABADO)).toBe(false);
    });

    it('os fatos do trecho encerrado vão ao motor novo e não mudam o plano dele', async () => {
      const servico = await subir(iso(SABADO, '15:40:00'));
      // Da manhã: o sinal da Missa (o input só dela) e a reserva dela, que falhou.
      const daManha: Fato[] = [
        { tipo: 'sinal', input: 'KEY-SRT', presente: true, em: t('10:00') },
        { tipo: 'arquivoFalhou', itemId: 'missa', alvo: 'reserva', caminho: 'D:\\reserva.mp4', em: t('10:01') },
      ];
      await servico.fatos.insert(daManha.map((fato) => ({ data: SABADO, fato })));
      await continuada(servico);

      await servico.ciclo(t('15:50'));
      const motor = servico.playout.runtime.motor!;
      expect(motor.grade.itens.map((item) => item.id)).toEqual(['show']);
      expect(motor.fatos()).toEqual(daManha);
      const nominal = planoNominal(motor.grade, servico.playout.runtime.tempos);
      expect(motor.linha()).toEqual(nominal);
      expect(motor.sinais()).toEqual([]);
      await servico.ciclo(t('16:00'));
      expect(noAr(servico.rt.vmix.chamadas)).toEqual(['16:00:00 noAr carregado:show:item corte pos:0']);
      expect(motor.linha()).toEqual(nominal);
      expect(servico.rt.avisos.avisos).toEqual([]);
      // O registro do dia lê os fatos do motor em andamento: os da manhã estão lá.
      expect(servico.playout.fatosDe(SABADO)).toEqual(daManha);
    });
  });

  it('sem grade: GET /api/no-ar com data null; assumir-manual 409', async () => {
    const servico = await subir(iso(SABADO, '10:00:00'));
    await servico.ciclo(t('10:00'));

    const get = await servico.teste.http.get('/api/no-ar');
    expect(get.status).toBe(200);
    expect(get.body).toEqual({
      agora: t('10:00'),
      fase: 'semGrade',
      data: null,
      inicioDaGrade: null,
      fimDaGrade: null,
      manual: false,
      manualDesde: null,
      noAr: null,
      atual: null,
      proximo: null,
      lista: [],
      sinais: [],
      gravando: null,
      gcsNoAr: [],
      vmix: null,
    });

    for (const rota of ['/api/no-ar/assumir-manual', '/api/no-ar/retomar']) {
      const res = await servico.teste.http.post(rota).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ statusCode: 409, message: ['nenhuma grade no ar'] });
    }
    await servico.playout.esperarGravacoes();
    expect(await servico.eventos.find()).toEqual([]);
  });

  it('GET /api/no-ar mostra o item atual e o próximo', async () => {
    const servico = await subir(iso(SABADO, '09:55:00'));
    await armar(servico, SABADO, [
      gravadoArmado('abertura', 'Abertura', 30, '10:00:00'),
      gravadoArmado('jornal', 'Jornal', 20, null),
      missa('11:00:00', '12:00:00'),
    ]);
    await servico.ciclo(t('09:55'));
    const noArAgora = async () => (await servico.teste.http.get('/api/no-ar')).body;

    // Antes do primeiro item: a Rede Minas, que vem do começo do dia (início sem número: null).
    // A lista é a da linha do motor: sem sinal da Missa ainda, ela a espera na contingência e entra a reserva.
    const item = (itemId: string, nome: string, inicio: string, fim: string, desfecho: string) => ({
      tipo: 'item',
      itemId,
      nome,
      inicio: t(inicio),
      fim: t(fim),
      desfecho,
      conflito: null,
    });
    const contingencia = (inicio: string, fim: string) => ({
      tipo: 'contingencia',
      itemId: null,
      nome: null,
      inicio: t(inicio),
      fim: t(fim),
      desfecho: null,
      conflito: null,
    });
    expect(await noArAgora()).toEqual({
      agora: t('09:55'),
      fase: 'preparo',
      data: SABADO,
      inicioDaGrade: t('10:00'),
      fimDaGrade: t('12:00'),
      manual: false,
      manualDesde: null,
      noAr: 'Rede Minas no ar',
      atual: { itemId: null, nome: null, fonte: 'redeMinas', inicio: null, fim: t('10:00') },
      proximo: { itemId: 'abertura', nome: 'Abertura', inicio: t('10:00') },
      lista: [
        item('abertura', 'Abertura', '10:00', '10:30', 'ok'),
        item('jornal', 'Jornal', '10:30', '10:50', 'ok'),
        contingencia('10:50', '11:05'),
        item('missa', 'Missa', '11:00', '12:00', 'reserva'),
        contingencia('11:35', '12:00'),
      ],
      sinais: [{ input: 'KEY-SRT', presente: null }],
      gravando: null,
      gcsNoAr: [],
      vmix: null,
    });

    servico.teste.relogio.avancar(40 * 60_000);
    expect(await noArAgora()).toMatchObject({
      agora: t('10:35'),
      noAr: 'Jornal no ar',
      atual: { itemId: 'jornal', nome: 'Jornal', fonte: 'gravado', inicio: t('10:30'), fim: t('10:50') },
      proximo: { itemId: 'missa', nome: 'Missa', inicio: t('11:00') },
    });

    // A sobra antes do fixo não é item. Sem sinal da Missa ainda, a linha a espera na contingência até a reserva.
    servico.teste.relogio.avancar(20 * 60_000);
    expect(await noArAgora()).toMatchObject({
      agora: t('10:55'),
      noAr: 'contingência no ar até 11h05 (reserva de Missa)',
      atual: { itemId: null, nome: null, fonte: 'contingencia', inicio: t('10:50'), fim: t('11:00') },
      proximo: { itemId: 'missa', nome: 'Missa', inicio: t('11:00') },
    });

    // Com o sinal: a Missa no ar e nenhum item depois dela.
    servico.rt.sinais.definir('KEY-SRT', true);
    await servico.ler(t('11:00'));
    servico.teste.relogio.avancar(10 * 60_000);
    expect(await noArAgora()).toMatchObject({
      agora: t('11:05'),
      noAr: 'Missa no ar',
      atual: { itemId: 'missa', nome: 'Missa', fonte: 'live', inicio: t('11:00'), fim: t('12:00') },
      proximo: null,
      sinais: [{ input: 'KEY-SRT', presente: true }],
    });
  });

  it('GET /api/no-ar: o item que vai ser pulado não é o próximo', async () => {
    const servico = await subir(iso(SABADO, '10:05:00'));
    // O Jornal (em seguida) não cabe entre a Abertura e o Show das 10:30.
    await armar(servico, SABADO, [
      gravadoArmado('abertura', 'Abertura', 30, '10:00:00'),
      gravadoArmado('jornal', 'Jornal', 20, null),
      gravadoArmado('show', 'Show', 30, '10:30:00'),
    ]);
    await servico.ciclo(t('10:05'));
    expect((await servico.teste.http.get('/api/no-ar')).body.proximo).toEqual({
      itemId: 'show',
      nome: 'Show',
      inicio: t('10:30'),
    });
  });

  describe('GET /api/no-ar: fase, lista do dia, gravando, GCs e manual, só da memória', () => {
    const gc1: AcaoGc = { gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5_000, duracaoMs: 8_000 };
    /** A grade de hoje: A às 10:00 (30 min, com o gc1 de +5 s por 8 s), a contingência e B das 11:00 às 12:00. */
    const deHoje = (): ItemDia[] => [
      { ...gravadoArmado('a', 'A', 30, '10:00:00'), gcs: [gc1] },
      gravadoArmado('b', 'B', 60, '11:00:00'),
    ];
    const situacao = async (servico: Servico) => (await servico.teste.http.get('/api/no-ar').expect(200)).body;

    it('antes do preparo: fase antes, data de hoje e a lista pelo plano', async () => {
      const servico = await subir(iso(SABADO, '03:00:00'));
      await armar(servico, SABADO, deHoje());

      const body = await situacao(servico);
      expect(body).toMatchObject({
        fase: 'antes',
        data: SABADO,
        inicioDaGrade: t('10:00'),
        fimDaGrade: t('12:00'),
        atual: null,
      });
      expect(body.lista[0]).toMatchObject({ tipo: 'item', nome: 'A', inicio: t('10:00') });
      // Sem motor: nada no ar pela grade, nenhum sinal, nem gravação lida.
      expect(body).toEqual({
        agora: t('03:00'),
        fase: 'antes',
        data: SABADO,
        inicioDaGrade: t('10:00'),
        fimDaGrade: t('12:00'),
        manual: false,
        manualDesde: null,
        noAr: null,
        atual: null,
        proximo: null,
        lista: [
          { tipo: 'item', itemId: 'a', nome: 'A', inicio: t('10:00'), fim: t('10:30'), desfecho: 'ok', conflito: null },
          {
            tipo: 'contingencia',
            itemId: null,
            nome: null,
            inicio: t('10:30'),
            fim: t('11:00'),
            desfecho: null,
            conflito: null,
          },
          { tipo: 'item', itemId: 'b', nome: 'B', inicio: t('11:00'), fim: t('12:00'), desfecho: 'ok', conflito: null },
        ],
        sinais: [],
        gravando: null,
        gcsNoAr: [],
        vmix: null,
      });
    });

    it('09:55 sem motor: preparo; 12:01: encerrada', async () => {
      const servico = await subir(iso(SABADO, '09:55:00'));
      await armar(servico, SABADO, deHoje());
      expect(await situacao(servico)).toMatchObject({ fase: 'preparo', data: SABADO, atual: null });

      // O preparo começa 10 min antes do primeiro item; sem motor, a grade segue em preparo até o fim do plano.
      servico.teste.relogio.agora = t('09:50') - 1;
      expect((await situacao(servico)).fase).toBe('antes');
      servico.teste.relogio.agora = t('09:50');
      expect((await situacao(servico)).fase).toBe('preparo');
      servico.teste.relogio.agora = t('12:00') - 1;
      expect((await situacao(servico)).fase).toBe('preparo');
      servico.teste.relogio.agora = t('12:00');
      expect((await situacao(servico)).fase).toBe('encerrada');

      servico.teste.relogio.agora = t('12:01');
      const body = await situacao(servico);
      expect(body).toMatchObject({
        fase: 'encerrada',
        data: SABADO,
        inicioDaGrade: t('10:00'),
        fimDaGrade: t('12:00'),
      });
      expect(body.lista).toHaveLength(3);
    });

    it('a grade que o motor encerrou antes do fim do plano: encerrada', async () => {
      // Missa sem reserva das 10:00 ao limite das 11:00: cai às 10:10 e não volta (encerra 1 min depois).
      const semReserva: ItemDia = {
        id: 'missa',
        nome: 'Missa',
        tipo: 'live',
        inicio: { tipo: 'fixo', horario: '10:00:00' },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
        input: 'SRT Missa',
        limite: '11:00:00',
        reserva: null,
        congelado: { tipo: 'live', inputKey: 'KEY-SRT', reserva: null },
      };
      const servico = await subir(iso(SABADO, '09:55:00'));
      await armar(servico, SABADO, [semReserva]);
      await servico.ciclo(t('09:55'));
      servico.rt.sinais.definir('KEY-SRT', true);
      await servico.ler(t('10:00'));
      await servico.ciclo(t('10:00'));
      servico.rt.sinais.definir('KEY-SRT', false);
      await servico.ler(t('10:10'));
      for (const hora of ['10:10', '10:10:15', '10:11', '10:11:01', '10:12']) await servico.ciclo(t(hora));
      expect(servico.playout.dataEmAndamento).toBeNull();

      servico.teste.relogio.agora = t('10:12');
      expect(await situacao(servico)).toMatchObject({ fase: 'encerrada', data: SABADO, fimDaGrade: t('11:00') });
    });

    it('sem grade armada hoje: semGrade, data null, lista vazia', async () => {
      const servico = await subir(iso(SABADO, '10:00:00'));
      // Hoje com grade não armada; amanhã, armada.
      const naoArmada = { data: SABADO, armada: false, armadaEm: null, itens: deHoje(), gravacoes: [], atualizadoEm: 1 };
      await servico.grades.save(naoArmada);
      await armar(servico, DOMINGO, deHoje());

      expect(await situacao(servico)).toMatchObject({
        fase: 'semGrade',
        data: null,
        inicioDaGrade: null,
        fimDaGrade: null,
        lista: [],
      });
    });

    it('armar e desarmar mudam a lista na hora', async () => {
      const servico = await subir(iso(SABADO, '08:00:00'));
      const nomes = async () => (await situacao(servico)).lista.map((linha: { nome: string | null }) => linha.nome);
      expect(await nomes()).toEqual([]);

      await armar(servico, SABADO, deHoje());
      expect(await nomes()).toEqual(['A', null, 'B']);

      const desarmar = await servico.teste.http.post(`/api/grades/${SABADO}/desarmar`).send({});
      expect(desarmar.status).toBe(200);
      expect(await situacao(servico)).toMatchObject({ fase: 'semGrade', lista: [] });
    });

    it('a consulta não lê o banco', async () => {
      const servico = await subir(iso(SABADO, '09:55:00'));
      await armar(servico, SABADO, deHoje());
      await servico.playout.esperarGravacoes();
      const repos = [GradeEntidade, ModeloEntidade, FatoSalvo, Evento].map((e) =>
        servico.teste.app.get<Repository<object>>(getRepositoryToken(e)),
      );
      const metodos = ['find', 'findBy', 'findOne', 'findOneBy', 'count', 'query', 'createQueryBuilder'] as const;
      const espias = repos.flatMap((r) => metodos.map((m) => jest.spyOn(r, m)));

      // Sem motor e com ele (o que o ciclo faz não conta: só as consultas).
      expect((await situacao(servico)).fase).toBe('preparo');
      for (const espia of espias) expect(espia).not.toHaveBeenCalled();
      await servico.ciclo(t('09:55'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      for (const espia of espias) espia.mockClear();
      expect((await situacao(servico)).lista).toHaveLength(3);
      for (const espia of espias) expect(espia).not.toHaveBeenCalled();
    });

    it('vmix: null sem vigia; com vigia, { situacao, desde, tentativas } só com a grade em andamento e fora do manual', async () => {
      const sem = await subir(iso(SABADO, '09:55:00'));
      await armar(sem, SABADO, deHoje());
      await sem.ciclo(t('09:55'));
      expect(sem.playout.dataEmAndamento).toBe(SABADO);
      expect((await situacao(sem)).vmix).toBeNull();

      const estado = jest.fn((): EstadoDoVigia => ({ situacao: 'reabrindo', desde: t('09:54'), tentativas: 2 }));
      const vigia = { passo: async () => undefined, estado, fimDaGrade: () => undefined };
      const servico = await subir(iso(SABADO, '09:40:00'), { vigia });
      await armar(servico, SABADO, deHoje());
      // Sem grade em andamento, ninguém vigia: o campo é null e o estado do vigia nem é lido.
      expect((await situacao(servico)).vmix).toBeNull();
      expect(estado).not.toHaveBeenCalled();

      servico.teste.relogio.agora = t('09:55');
      await servico.ciclo(t('09:55'));
      const corpo = await situacao(servico);
      expect(corpo.vmix).toEqual({ situacao: 'reabrindo', desde: t('09:54'), tentativas: 2 });
      expect(Object.keys(corpo.vmix).sort()).toEqual(['desde', 'situacao', 'tentativas']);

      // No manual o vigia não age: o campo volta a ser null; ao retomar, volta o estado dele.
      await servico.teste.http.post('/api/no-ar/assumir-manual').send({}).expect(200);
      expect((await situacao(servico)).vmix).toBeNull();
      await servico.teste.http.post('/api/no-ar/retomar').send({}).expect(200);
      expect((await situacao(servico)).vmix).toEqual({ situacao: 'reabrindo', desde: t('09:54'), tentativas: 2 });
    });

    it('com motor: noAr, contingência na lista, gravando, GC no ar e manual desde', async () => {
      const servico = await subir(iso(SABADO, '09:55:00'));
      await armar(servico, SABADO, deHoje());
      servico.rt.estado.gravando = true;
      await servico.ciclo(t('09:55'));
      await servico.ciclo(t('10:00'));
      await servico.ciclo(t('10:00:06'));
      expect(servico.rt.gc.chamadas).toContain('10:00:06 gc entrar gc1');
      await servico.ler(t('10:00:08'));

      servico.teste.relogio.agora = t('10:00:10');
      const comGc = await situacao(servico);
      expect(comGc).toMatchObject({ fase: 'noAr', data: SABADO, gravando: true, manual: false, manualDesde: null });
      expect(comGc.gcsNoAr).toEqual([{ gcPadraoId: 'gc1', ate: t('10:00:13') }]);
      expect(comGc.lista.map((l: { tipo: string; nome: string | null }) => [l.tipo, l.nome])).toEqual([
        ['item', 'A'],
        ['contingencia', null],
        ['item', 'B'],
      ]);

      // O GC sai; às 10:05 o operador assume o manual.
      await servico.ciclo(t('10:00:13'));
      await servico.ler(t('10:05'));
      servico.teste.relogio.agora = t('10:05');
      const assumir = await servico.teste.http.post('/api/no-ar/assumir-manual').send({});
      expect(assumir.status).toBe(200);
      const body = await situacao(servico);
      expect(assumir.body).toEqual(body);
      expect(body).toMatchObject({ fase: 'noAr', gravando: true, manual: true, manualDesde: t('10:05') });
      expect(body.gcsNoAr).toEqual([]);

      // Assumir de novo não muda o desde.
      servico.teste.relogio.agora = t('10:06');
      await servico.teste.http.post('/api/no-ar/assumir-manual').send({}).expect(200);
      expect((await situacao(servico)).manualDesde).toBe(t('10:05'));

      // Leitura do vMix velha (a última foi às 10:05, há mais de 15 s): a gravação não é sabida.
      expect((await situacao(servico)).gravando).toBeNull();

      // Depois do fim, o motor em manual não fecha o ar e segue: a grade está encerrada; retomar limpa o desde.
      await servico.ciclo(t('12:00'));
      expect(servico.playout.dataEmAndamento).toBe(SABADO);
      servico.teste.relogio.agora = t('12:00');
      expect(await situacao(servico)).toMatchObject({ fase: 'encerrada', data: SABADO, manual: true });
      const retomar = await servico.teste.http.post('/api/no-ar/retomar').send({});
      expect(retomar.status).toBe(200);
      expect(retomar.body).toMatchObject({ manual: false, manualDesde: null });
    });
  });

  it('gravação que falha vai para o log e não para as seguintes', async () => {
    const linhas: string[] = [];
    const servico = await subir(iso(SABADO, '09:55:00'), {
      dependencias: { log: { info: (m) => linhas.push(`info: ${m}`), erro: (m) => linhas.push(`erro: ${m}`) } },
    });
    await armar(servico, SABADO, [missa()]);
    await servico.ciclo(t('09:55'));
    jest.spyOn(servico.fatos, 'insert').mockRejectedValueOnce(new Error('disco cheio'));

    servico.rt.sinais.definir('KEY-SRT', true);
    await servico.ler(t('10:00'));
    servico.rt.sinais.definir('KEY-SRT', false);
    await servico.ler(t('10:01'));
    await servico.playout.esperarGravacoes();

    expect(linhas).toEqual([`erro: Grade de ${SABADO}: falha ao guardar fatos no banco (disco cheio)`]);
    expect((await servico.fatos.find({ order: { id: 'ASC' } })).map((f) => f.fato)).toEqual([
      { tipo: 'sinal', input: 'KEY-SRT', presente: false, em: t('10:01') },
    ]);
    // O motor segue com os dois.
    expect(servico.playout.runtime.motor?.fatos()).toHaveLength(2);
  });

  it('o banco que falha: um registroSemGravar com a data; seguida, nenhum; depois de gravar, de novo', async () => {
    const central = new CentralFalsa();
    const linhas: string[] = [];
    const servico = await subir(iso(SABADO, '09:55:00'), {
      dependencias: { central, log: { info: (m) => linhas.push(`info: ${m}`), erro: (m) => linhas.push(`erro: ${m}`) } },
    });
    await armar(servico, SABADO, [missa()]);
    await servico.ciclo(t('09:55'));
    const insert = jest.spyOn(servico.fatos, 'insert');
    const sinal = async (presente: boolean, hora: string): Promise<void> => {
      servico.rt.sinais.definir('KEY-SRT', presente);
      await servico.ler(t(hora));
      await servico.playout.esperarGravacoes();
    };

    // A primeira falha relata; a seguinte (ainda sem gravar) só vai para o log.
    insert.mockRejectedValueOnce(new Error('disco cheio')).mockRejectedValueOnce(new Error('disco cheio de novo'));
    await sinal(true, '10:00');
    expect(central.falhas).toEqual([
      {
        tipo: 'registroSemGravar',
        data: SABADO,
        detalhe: `Grade de ${SABADO}: falha ao guardar fatos no banco (disco cheio)`,
      },
    ]);
    await sinal(false, '10:01');
    expect(central.falhas).toHaveLength(1);
    expect(linhas.filter((l) => l.startsWith('erro: Grade de'))).toHaveLength(2);

    // Uma gravação que dá certo encerra a sequência; a falha seguinte relata de novo.
    await sinal(true, '10:02');
    expect(central.falhas).toHaveLength(1);
    insert.mockRejectedValueOnce(new Error('banco travado'));
    await sinal(false, '10:03');
    expect(central.falhas).toEqual([
      expect.objectContaining({ tipo: 'registroSemGravar' }),
      {
        tipo: 'registroSemGravar',
        data: SABADO,
        detalhe: `Grade de ${SABADO}: falha ao guardar fatos no banco (banco travado)`,
      },
    ]);
  });

  it('a central que lança ao relatar o registroSemGravar não quebra a fila de gravações', async () => {
    const central = new CentralFalsa();
    jest.spyOn(central, 'relatarFalha').mockImplementation(() => {
      throw new Error('central quebrou');
    });
    const servico = await subir(iso(SABADO, '09:55:00'), { dependencias: { central } });
    await armar(servico, SABADO, [missa()]);
    await servico.ciclo(t('09:55'));
    jest.spyOn(servico.fatos, 'insert').mockRejectedValueOnce(new Error('disco cheio'));

    servico.rt.sinais.definir('KEY-SRT', true);
    await servico.ler(t('10:00'));
    servico.rt.sinais.definir('KEY-SRT', false);
    await servico.ler(t('10:01'));
    await servico.playout.esperarGravacoes();

    // A primeira gravação falhou e a central lançou; a segunda entrou normalmente.
    expect((await servico.fatos.find()).map((f) => f.fato)).toEqual([
      { tipo: 'sinal', input: 'KEY-SRT', presente: false, em: t('10:01') },
    ]);
  });

  it('gravações em fila: a seguinte espera a anterior, e os fatos ficam na ordem do motor', async () => {
    const servico = await subir(iso(SABADO, '09:55:00'));
    await armar(servico, SABADO, [missa()]);
    await servico.ciclo(t('09:55'));
    const inserir = servico.fatos.insert.bind(servico.fatos);
    let soltar!: () => void;
    const presa = new Promise<void>((resolve) => (soltar = resolve));
    const insert = jest.spyOn(servico.fatos, 'insert').mockImplementationOnce(async (linhas) => {
      await presa;
      return inserir(linhas);
    });

    servico.rt.sinais.definir('KEY-SRT', true);
    await servico.ler(t('10:00'));
    servico.rt.sinais.definir('KEY-SRT', false);
    await servico.ler(t('10:01'));
    await esvaziar();
    expect(insert).toHaveBeenCalledTimes(1);

    soltar();
    await servico.playout.esperarGravacoes();
    expect(insert).toHaveBeenCalledTimes(2);
    expect((await servico.fatos.find({ order: { id: 'ASC' } })).map((f) => f.fato)).toEqual([
      { tipo: 'sinal', input: 'KEY-SRT', presente: true, em: t('10:00') },
      { tipo: 'sinal', input: 'KEY-SRT', presente: false, em: t('10:01') },
    ]);
  });

  it('na partida carrega a grade armada de ontem, que ainda fecha depois da meia-noite', async () => {
    const antes = await subir(iso(SEXTA, '12:00:00'));
    await antes.grades.save({
      data: SEXTA,
      armada: true,
      armadaEm: 1,
      itens: [gravadoArmado('show', 'Show', 50, '23:00:00')],
      gravacoes: [],
      atualizadoEm: 1,
    });
    await fechar(antes);

    // Sábado 00:05: a grade da sexta terminou às 23:50 e o motor dela ainda fecha o ar (até 00:20).
    const servico = await subir(iso(SABADO, '00:05:00'));
    await servico.ciclo(t('00:05'));
    expect(noAr(servico.rt.vmix.chamadas)).toEqual(['00:05:00 noAr fixo:redeMinas corte pos:0']);
  });

  it('grade armada que o motor não lê: fica de fora, com o motivo no log, e o serviço sobe', async () => {
    const antes = await subir(iso(SABADO, '08:00:00'));
    const semCongelado = { ...gravadoArmado('abertura', 'Abertura', 30, '10:00:00'), congelado: null };
    await antes.grades.save({
      data: SABADO,
      armada: true,
      armadaEm: 1,
      itens: [semCongelado],
      gravacoes: [],
      atualizadoEm: 1,
    });
    await fechar(antes);

    const linhas: string[] = [];
    const servico = await subir(iso(SABADO, '09:55:00'), {
      dependencias: { log: { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) } },
    });
    await servico.ciclo(t('10:00'));
    expect(servico.playout.dataEmAndamento).toBeNull();
    expect(servico.rt.vmix.chamadas).toEqual([]);
    expect(linhas).toEqual([
      `Grade de ${SABADO}: armada, mas não pôde ser carregada (o item "Abertura" não está congelado (a grade ` +
        'precisa estar armada)); ela não vai ao ar',
    ]);
  });

  it('desligar chama central.encerrar; ligar não faz nada (o sinal de vida quem liga é o runtime)', async () => {
    const rt = criarRuntimeDeTeste();
    const config = lerConfig({ vmix: { inputs: { redeMinas: '2', contingencia: 'C', telaSeguranca: 'T' } } });
    // As dependências reais (`criarDependencias`), menos o runtime: a central é a de verdade, desligada.
    const app = await criarApp({
      config,
      banco,
      lacos: true,
      dependencias: {
        relogio: () => t('09:00'),
        log: { info: () => undefined, erro: () => undefined },
        criarRuntime: (fonte, ganchos) => {
          const runtime = rt.criarRuntime(fonte, ganchos);
          jest.spyOn(runtime, 'iniciar').mockImplementation(() => undefined);
          return runtime;
        },
      },
    });
    const { central } = app.get<DependenciasServico>(DEPENDENCIAS);
    expect(central).toBeInstanceOf(CentralDeAvisos);
    const encerrar = jest.spyOn(central, 'encerrar');
    const manterSinal = jest.spyOn(central, 'manterSinal');

    await app.close();

    expect(encerrar).toHaveBeenCalledTimes(1);
    expect(manterSinal).not.toHaveBeenCalled();
  });

  it('com laços: liga a fila e o runtime; ao fechar, para o runtime, espera as gravações e desliga a fila', async () => {
    const ordem: string[] = [];
    const rt = criarRuntimeDeTeste();
    const config = lerConfig({ vmix: { inputs: { redeMinas: '2', contingencia: 'C', telaSeguranca: 'T' } } });
    const criar = (lacos: boolean) =>
      criarApp({
        config,
        banco,
        lacos,
        dependencias: {
          relogio: () => t('09:00'),
          log: { info: () => undefined, erro: () => undefined },
          avisos: rt.avisos,
          criarRuntime: (fonte, ganchos) => {
            const runtime = rt.criarRuntime(fonte, ganchos);
            jest.spyOn(runtime, 'iniciar').mockImplementation(() => void ordem.push('iniciar'));
            jest.spyOn(runtime, 'parar').mockImplementation(() => void ordem.push('parar'));
            return runtime;
          },
          ligar: () => void ordem.push('ligar'),
          desligar: () => void ordem.push('desligar'),
        },
      });

    const semLacos = await criar(false);
    await semLacos.close();
    expect(ordem).not.toContain('ligar');
    expect(ordem).not.toContain('iniciar');
    ordem.splice(0);

    const app = await criar(true);
    expect(ordem).toEqual(['ligar', 'iniciar']);
    const playout = app.get(PlayoutService);
    const dataSource = app.get(DataSource);
    const esperar = playout.esperarGravacoes.bind(playout);
    jest.spyOn(playout, 'esperarGravacoes').mockImplementation(async () => {
      ordem.push(dataSource.isInitialized ? 'esperar (banco aberto)' : 'esperar (banco fechado)');
      await esperar();
    });
    await app.close();
    expect(ordem).toEqual(['ligar', 'iniciar', 'parar', 'esperar (banco aberto)', 'desligar']);
    expect(dataSource.isInitialized).toBe(false);
  });
});
