import { EstadoVmix, InputVmix } from '../adaptadores/vmix/estado-vmix';
import { InfoArquivo } from '../midia/arquivos';
import { Linha, Segmento } from '../motor';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { discoFalso, midiaFalsa } from '../servico/testes/disco-falso';
import { horarioDe } from './horarios';
import { contingenciasEntreItens } from './plano';

// Agora: quinta 2026-12-10, 12:00 (o relógio padrão do serviço de teste). O modelo do sábado vira a grade de 12/12.
const SABADO = '2026-12-12';
const MIN = 60_000;
const RECENTE = Date.parse('2026-12-10T10:00:00-03:00');
const ANTES = Date.parse('2026-12-03T10:00:00-03:00');

/** 'HH:MM' de Brasília de um instante. */
const hm = (t: number): string => horarioDe(t).slice(0, 5);

interface ItemJson {
  itemId: string;
  inicio: number;
  fim: number;
  desfecho: string;
  arquivo: unknown;
}
/** O que o plano diz de cada item: id, início, fim e desfecho. */
const janelas = (itens: ItemJson[]) => itens.map((i) => [i.itemId, hm(i.inicio), hm(i.fim), i.desfecho]);

const arq = (caminho: string, modificadoEm = RECENTE, tamanho = 1000): InfoArquivo => ({ caminho, modificadoEm, tamanho });
const A1 = 'D:\\P\\A\\a1.mp4';
const C1 = 'D:\\P\\C\\c1.mp4';
const B = 'D:\\P\\b.mp4';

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

/** O item Rede Minas como a tela o manda: sem arquivo nem input. */
const redeMinas = (id: string, horario: string) => ({
  id,
  nome: 'Rede Minas',
  tipo: 'rede',
  inicio: inicioEm(horario),
  gravar: false,
  gcs: [],
});

/** A: fixo 10:00, a pasta de A; B: em seguida, um arquivo solto; C: fixo 11:00, a pasta de C. */
const ITEM_A = gravado('a', 'A', '10:00', pasta('D:\\P\\A'));
const ITEM_B = gravado('b', 'B', null, arquivo(B));
const ITEM_C = gravado('c', 'C', '11:00', pasta('D:\\P\\C'));
const A_B_C = [ITEM_A, ITEM_B, ITEM_C];

const inputVmix = (number: number, key: string, title: string): InputVmix => ({
  key,
  number,
  title,
  type: 'SRT',
  state: 'Running',
  posicaoMs: 0,
  duracaoMs: 0,
  meterF1: 0,
  meterF2: 0,
});
const ESTADO: EstadoVmix = {
  versao: '29.0.0.0',
  edicao: '4K',
  inputs: [inputVmix(1, 'KEY-MISSA', 'SRT Missa'), inputVmix(2, 'KEY-CULTO', 'SRT Culto')],
  ativo: 1,
  externo: true,
  gravando: false,
};

describe('plano previsto', () => {
  let pastas: Record<string, InfoArquivo[]>;
  let soltos: InfoArquivo[];
  let disco: ReturnType<typeof discoFalso>;
  let midia: ReturnType<typeof midiaFalsa>;
  const vmixEstado = jest.fn<Promise<EstadoVmix>, []>();
  let teste: AppDeTeste;
  let http: AppDeTeste['http'];

  /** Sobe o serviço com o disco e o ffprobe falsos de agora (os testes mexem em `pastas`, `soltos` e `midia` antes). */
  async function subir(duracoes: Record<string, number> = {}, padraoMs = 30 * MIN): Promise<void> {
    disco = discoFalso(pastas, soltos);
    midia = midiaFalsa(duracoes, padraoMs);
    teste = await criarAppDeTeste({ dependencias: { arquivos: disco, pastas: disco, midia, vmixEstado } });
    http = teste.http;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    pastas = { 'D:\\P\\A': [arq(A1)], 'D:\\P\\C': [arq(C1)] };
    soltos = [arq(B)];
    vmixEstado.mockResolvedValue(ESTADO);
  });

  afterEach(() => teste.fechar());

  const salvarModelo = (dia: number, itens: object[], gravacoes: object[] = []) =>
    http.put(`/api/modelos/${dia}`).send({ itens, gravacoes }).expect(200);
  const gerarSabado = () => http.post(`/api/grades/${SABADO}/gerar`).send({}).expect(200);

  describe('GET /api/modelos/:dia/plano', () => {
    it('horários, contingência entre itens, na próxima data do dia', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, A_B_C);

      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.data).toBe(SABADO);
      expect(janelas(body.itens)).toEqual([
        ['a', '10:00', '10:30', 'ok'],
        ['b', '10:30', '10:50', 'ok'],
        ['c', '11:00', '11:30', 'ok'],
      ]);
      expect(body.contingencias.map((c: { inicio: number; fim: number }) => [hm(c.inicio), hm(c.fim)])).toEqual([['10:50', '11:00']]);
      expect(body.itens[0].arquivo).toEqual({ caminho: A1, modificadoEm: RECENTE, tamanho: 1000, duracaoMs: 30 * MIN, antigo: false });
      expect(body.itens[0].reserva).toBeNull();
      expect(body.itens[1].arquivo).toMatchObject({ caminho: B, duracaoMs: 20 * MIN });
      expect(body.conflitos).toEqual([]);
      expect(body.problemas).toEqual([]);
    });

    it('o plano com a Rede Minas no meio: o item vai até o próximo fixo, sem arquivo nem reserva, e não lê o vMix', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, [
        gravado('a', 'A', '08:00', pasta('D:\\P\\A')),
        redeMinas('r', '09:00'),
        gravado('b', 'B', '14:00', arquivo(B)),
      ]);

      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(janelas(body.itens)).toEqual([
        ['a', '08:00', '08:30', 'ok'],
        ['r', '09:00', '14:00', 'ok'],
        ['b', '14:00', '14:20', 'ok'],
      ]);
      expect(body.itens[1].arquivo).toBeNull();
      expect(body.itens[1].reserva).toBeNull();
      // A contingência é a do buraco antes da Rede Minas; a própria Rede Minas não conta como contingência.
      expect(body.contingencias.map((c: { inicio: number; fim: number }) => [hm(c.inicio), hm(c.fim)])).toEqual([['08:30', '09:00']]);
      expect(body.conflitos).toEqual([]);
      expect(body.problemas).toEqual([]);
      expect(vmixEstado).not.toHaveBeenCalled();
    });

    it('o dia de hoje é a data de hoje', async () => {
      await subir();
      await salvarModelo(4, [ITEM_A]);
      expect((await http.get('/api/modelos/4/plano').expect(200)).body.data).toBe('2026-12-10');
    });

    it('um episódio com mais de 7 dias na data da grade vem marcado como antigo', async () => {
      pastas['D:\\P\\A'] = [arq(A1, ANTES)];
      await subir();
      await salvarModelo(6, [ITEM_A]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.itens[0].arquivo).toMatchObject({ caminho: A1, antigo: true });
    });

    it('conflito: o texto do motor, com o item', async () => {
      await subir({ [B]: 40 * MIN });
      await salvarModelo(6, A_B_C);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.conflitos).toEqual([{ itemId: 'b', texto: '"B" passa das 11h00 em 10 min' }]);
      expect(janelas(body.itens)).toEqual([
        ['a', '10:00', '10:30', 'ok'],
        ['b', '10:30', '11:00', 'cortadoPorFixo'],
        ['c', '11:00', '11:30', 'ok'],
      ]);
      expect(body.problemas).toEqual([]);
    });

    it('conflito de gravação: sem item', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, A_B_C, [{ horario: '09:00', comando: 'iniciar' }]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.conflitos).toEqual([{ itemId: null, texto: 'gravação das 09h00: iniciada e nunca parada' }]);
    });

    it('item pulado: o conflito e o desfecho', async () => {
      // B (em seguida) não cabe: A ocupa 10:00-11:00 e o fixo C é às 11:00.
      await subir({ [B]: 20 * MIN, [A1]: 60 * MIN });
      await salvarModelo(6, A_B_C);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.conflitos).toEqual([{ itemId: 'b', texto: '"B" não cabe antes do próximo fixo e vai ser pulado' }]);
      expect(body.itens[1]).toMatchObject({ itemId: 'b', desfecho: 'pulado' });
      expect(body.contingencias).toEqual([]);
    });

    it('pasta sem vídeo: problema, arquivo null e o item com duração zero', async () => {
      pastas['D:\\P\\A'] = [];
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, A_B_C);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([{ itemId: 'a', texto: 'a pasta "D:\\P\\A" não tem nenhum vídeo' }]);
      expect(body.itens[0].arquivo).toBeNull();
      expect(hm(body.itens[0].inicio)).toBe('10:00');
      expect(hm(body.itens[0].fim)).toBe('10:00');
      expect(hm(body.itens[1].inicio)).toBe('10:00');
      expect(body.conflitos).toEqual([]);
    });

    it('arquivo que sumiu e pasta que não existe: um problema por item, com o motivo do disco', async () => {
      soltos = [];
      delete pastas['D:\\P\\C'];
      await subir();
      await salvarModelo(6, A_B_C);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([
        { itemId: 'b', texto: 'o arquivo "D:\\P\\b.mp4" não existe' },
        { itemId: 'c', texto: 'a pasta "D:\\P\\C" não existe' },
      ]);
      expect(body.itens.map((i: ItemJson) => i.arquivo !== null)).toEqual([true, false, false]);
      expect(midia.duracaoMs).toHaveBeenCalledTimes(1);
    });

    it('vídeo da pasta que não dá para ler: um problema com o nome dele, sem episódio escolhido', async () => {
      await subir();
      // O disco de verdade rejeita assim (`ArquivosDoDisco.listar`); só a pasta A falha, a C segue.
      const listar = disco.listar;
      jest.spyOn(disco, 'listar').mockImplementation((pasta) =>
        pasta === 'D:\\P\\A' ? Promise.reject(new Error(`não deu para ler o vídeo "${A1}" (EBUSY)`)) : listar(pasta),
      );
      await salvarModelo(6, A_B_C);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([{ itemId: 'a', texto: `não deu para ler o vídeo "${A1}" (EBUSY)` }]);
      expect(body.itens.map((i: ItemJson) => i.arquivo !== null)).toEqual([false, true, true]);
    });

    it('ffprobe que falha: problema com o motivo, arquivo sem duração', async () => {
      await subir({ [A1]: -1, [B]: 20 * MIN });
      await salvarModelo(6, A_B_C);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([{ itemId: 'a', texto: 'não deu para ler a duração de "a1.mp4": arquivo corrompido' }]);
      expect(body.itens[0].arquivo).toMatchObject({ caminho: A1, duracaoMs: null });
      // Sem duração, o item ocupa zero: o B segue às 10:00.
      expect(hm(body.itens[1].inicio)).toBe('10:00');
    });

    it('cortes encurtam o item: o seguinte começa na duração cortada; o arquivo mostra a duração dele', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, [{ ...ITEM_A, cortes: { inicioMs: 10_000, fimMs: 20_000 } }, ITEM_B, ITEM_C]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(horarioDe(body.itens[0].fim)).toBe('10:29:30');
      expect(horarioDe(body.itens[1].inicio)).toBe('10:29:30');
      expect(body.itens[0].arquivo).toMatchObject({ caminho: A1, duracaoMs: 30 * MIN });
      expect(body.problemas).toEqual([]);
    });

    it('cortes que somam a duração do vídeo dão o problema e o item não ocupa tempo', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, [{ ...ITEM_A, cortes: { inicioMs: 20 * MIN, fimMs: 10 * MIN } }, ITEM_B, ITEM_C]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([
        { itemId: 'a', texto: 'os cortes somam 30:00 e o vídeo "a1.mp4" tem 30:00: não sobra nada para o ar' },
      ]);
      expect(body.itens[0].arquivo).toMatchObject({ caminho: A1, duracaoMs: 30 * MIN });
      expect(janelas(body.itens)).toEqual([
        ['a', '10:00', '10:00', 'ok'],
        ['b', '10:00', '10:20', 'ok'],
        ['c', '11:00', '11:30', 'ok'],
      ]);
    });

    it('cortes de um vídeo de mais de 1 h: a duração no texto com as horas', async () => {
      await subir({ [A1]: 3_725_000 });
      await salvarModelo(6, [{ ...ITEM_A, cortes: { inicioMs: 3_600_000, fimMs: 125_000 } }]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([
        { itemId: 'a', texto: 'os cortes somam 1:02:05 e o vídeo "a1.mp4" tem 1:02:05: não sobra nada para o ar' },
      ]);
    });

    it('cortes com o ffprobe que falha: só o problema da duração, como sem cortes', async () => {
      await subir({ [A1]: -1 });
      await salvarModelo(6, [{ ...ITEM_A, cortes: { inicioMs: 20 * MIN, fimMs: 10 * MIN } }]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([
        { itemId: 'a', texto: 'não deu para ler a duração de "a1.mp4": arquivo corrompido' },
      ]);
    });

    it('live: o input que não está no vMix', async () => {
      await subir();
      await salvarModelo(6, [live('l', 'L', '12:00', '13:00', 'SRT9', null)]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toContainEqual({ itemId: 'l', texto: 'não achei o input "SRT9" no vMix' });
      expect(body.itens[0]).toMatchObject({ itemId: 'l', desfecho: 'limite', arquivo: null, reserva: null });
      expect([hm(body.itens[0].inicio), hm(body.itens[0].fim)]).toEqual(['12:00', '13:00']);
    });

    it('live com o vMix fora: diz que não deu para conferir', async () => {
      vmixEstado.mockRejectedValue(new Error('vMix estado: sem resposta em 2000 ms'));
      await subir();
      await salvarModelo(6, [live('l', 'L', '12:00', '13:00', 'SRT9', null)]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toContainEqual({ itemId: 'l', texto: 'não deu para conferir o input "SRT9": o vMix não respondeu' });
    });

    it('live com o input achado e a reserva: sem problemas, a reserva com a duração; o vMix é lido uma vez', async () => {
      soltos = [arq(B), arq('D:\\P\\reserva.mp4')];
      await subir({ 'D:\\P\\reserva.mp4': 20 * MIN });
      await salvarModelo(6, [
        live('missa', 'Missa', '10:00', '11:00', 'srt missa', arquivo('D:\\P\\reserva.mp4')),
        live('culto', 'Culto', '11:00', '12:00', 'SRT Culto', null),
      ]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([]);
      expect(body.itens[0]).toMatchObject({ arquivo: null, reserva: { caminho: 'D:\\P\\reserva.mp4', duracaoMs: 20 * MIN, antigo: false } });
      expect(body.itens[1]).toMatchObject({ arquivo: null, reserva: null });
      expect(vmixEstado).toHaveBeenCalledTimes(1);
    });

    it('a reserva da live que não existe ou não abre: problema com "reserva:" na frente', async () => {
      soltos = [arq('D:\\P\\r2.mp4')];
      await subir({ 'D:\\P\\r2.mp4': -1 });
      await salvarModelo(6, [
        live('l1', 'L1', '10:00', '11:00', 'SRT Missa', arquivo('D:\\P\\r1.mp4')),
        live('l2', 'L2', '11:00', '12:00', 'SRT Culto', arquivo('D:\\P\\r2.mp4')),
      ]);
      const { body } = await http.get('/api/modelos/6/plano').expect(200);
      expect(body.problemas).toEqual([
        { itemId: 'l1', texto: 'reserva: o arquivo "D:\\P\\r1.mp4" não existe' },
        { itemId: 'l2', texto: 'reserva: não deu para ler a duração de "r2.mp4": arquivo corrompido' },
      ]);
      expect(body.itens[0].reserva).toBeNull();
      expect(body.itens[1].reserva).toMatchObject({ caminho: 'D:\\P\\r2.mp4', duracaoMs: null });
    });

    it('sem live, não lê o vMix', async () => {
      await subir();
      await salvarModelo(6, A_B_C);
      await http.get('/api/modelos/6/plano').expect(200);
      expect(vmixEstado).not.toHaveBeenCalled();
    });

    it('modelo sem itens: 404; dia que não existe: 400', async () => {
      await subir();
      expect((await http.get('/api/modelos/6/plano').expect(404)).body).toEqual({
        statusCode: 404,
        message: ['não há modelo para sábado'],
      });
      expect((await http.get('/api/modelos/7/plano').expect(400)).body).toEqual({
        statusCode: 400,
        message: ['dia da semana inválido: use 0 (domingo) a 6 (sábado)'],
      });
    });
  });

  describe('GET /api/grades/:data/plano', () => {
    it('grade não armada: o plano do rascunho, com o disco de agora', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, A_B_C);
      await gerarSabado();
      const { body } = await http.get(`/api/grades/${SABADO}/plano`).expect(200);
      expect(body.data).toBe(SABADO);
      expect(janelas(body.itens)).toEqual([
        ['a', '10:00', '10:30', 'ok'],
        ['b', '10:30', '10:50', 'ok'],
        ['c', '11:00', '11:30', 'ok'],
      ]);

      // Um vídeo mais novo na pasta entra no plano de agora, sem armar.
      pastas['D:\\P\\A'].push(arq('D:\\P\\A\\a2.mp4', RECENTE + 1));
      const depois = (await http.get(`/api/grades/${SABADO}/plano`).expect(200)).body;
      expect(depois.itens[0].arquivo).toMatchObject({ caminho: 'D:\\P\\A\\a2.mp4' });
    });

    it('grade armada: pelo congelado, sem ffprobe, disco nem vMix', async () => {
      pastas['D:\\P\\A'] = [arq(A1, ANTES)];
      soltos = [arq(B), arq('D:\\P\\reserva.mp4')];
      await subir({ [A1]: 30 * MIN, [B]: 20 * MIN, 'D:\\P\\reserva.mp4': 15 * MIN });
      await salvarModelo(6, [
        ITEM_A,
        ITEM_B,
        live('missa', 'Missa', '11:00', '12:00', 'SRT Missa', arquivo('D:\\P\\reserva.mp4')),
      ]);
      await gerarSabado();
      await http.post(`/api/grades/${SABADO}/armar`).send({}).expect(200);
      // Depois de armada, o disco muda e o vMix some: o plano continua o congelado.
      pastas['D:\\P\\A'].push(arq('D:\\P\\A\\a2.mp4', RECENTE));
      vmixEstado.mockRejectedValue(new Error('fora'));
      const listar = jest.spyOn(disco, 'listar');
      const info = jest.spyOn(disco, 'info');
      midia.duracaoMs.mockClear();
      vmixEstado.mockClear();

      const { body } = await http.get(`/api/grades/${SABADO}/plano`).expect(200);
      expect(midia.duracaoMs).not.toHaveBeenCalled();
      expect(listar).not.toHaveBeenCalled();
      expect(info).not.toHaveBeenCalled();
      expect(vmixEstado).not.toHaveBeenCalled();
      expect(hm(body.itens[1].inicio)).toBe('10:30');
      expect(body.itens[0].arquivo).toEqual({ caminho: A1, modificadoEm: ANTES, tamanho: 1000, duracaoMs: 30 * MIN, antigo: true });
      expect(body.itens[2].reserva).toMatchObject({ caminho: 'D:\\P\\reserva.mp4', duracaoMs: 15 * MIN, antigo: false });
      expect(body.problemas).toEqual([]);
    });

    it('grade armada com a Rede Minas no meio: pelo congelado, o item vai até o próximo fixo sem arquivo nem reserva', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, [
        gravado('a', 'A', '08:00', pasta('D:\\P\\A')),
        redeMinas('r', '09:00'),
        gravado('b', 'B', '14:00', arquivo(B)),
      ]);
      await gerarSabado();
      await http.post(`/api/grades/${SABADO}/armar`).send({}).expect(200);
      const { body } = await http.get(`/api/grades/${SABADO}/plano`).expect(200);
      expect(janelas(body.itens)).toEqual([
        ['a', '08:00', '08:30', 'ok'],
        ['r', '09:00', '14:00', 'ok'],
        ['b', '14:00', '14:20', 'ok'],
      ]);
      expect(body.itens[1].arquivo).toBeNull();
      expect(body.itens[1].reserva).toBeNull();
      expect(body.problemas).toEqual([]);
    });

    it('grade armada com cortes: o item dura a duração cortada; o arquivo, a dele', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, [{ ...ITEM_A, cortes: { inicioMs: 10_000, fimMs: 5000 } }, ITEM_B]);
      await gerarSabado();
      await http.post(`/api/grades/${SABADO}/armar`).send({}).expect(200);
      const { body } = await http.get(`/api/grades/${SABADO}/plano`).expect(200);
      expect(horarioDe(body.itens[0].fim)).toBe('10:29:45');
      expect(horarioDe(body.itens[1].inicio)).toBe('10:29:45');
      expect(body.itens[0].arquivo).toMatchObject({ caminho: A1, duracaoMs: 30 * MIN });
    });

    it('não armada: o ffprobe roda uma vez por arquivo entre dois planos', async () => {
      await subir({ [B]: 20 * MIN });
      await salvarModelo(6, A_B_C);
      await gerarSabado();
      await http.get(`/api/grades/${SABADO}/plano`).expect(200);
      await http.get(`/api/grades/${SABADO}/plano`).expect(200);
      expect(midia.duracaoMs).toHaveBeenCalledTimes(3);
    });

    it('grade sem itens: plano vazio, sem erro', async () => {
      await subir();
      await salvarModelo(6, A_B_C);
      await gerarSabado();
      await http.put(`/api/grades/${SABADO}`).send({ itens: [], gravacoes: [] }).expect(200);
      const { body } = await http.get(`/api/grades/${SABADO}/plano`).expect(200);
      expect(body).toEqual({ data: SABADO, itens: [], contingencias: [], conflitos: [], problemas: [] });
    });

    it('sem grade: 404; data que não existe: 400', async () => {
      await subir();
      expect((await http.get(`/api/grades/${SABADO}/plano`).expect(404)).body).toEqual({
        statusCode: 404,
        message: ['não há grade de sábado 12/12'],
      });
      expect((await http.get('/api/grades/2026-02-30/plano').expect(400)).body.message[0]).toMatch(/^data: data inválida/);
    });
  });
});

describe('contingenciasEntreItens', () => {
  const t = (hora: string): number => Date.parse(`${SABADO}T${hora}-03:00`);
  const segmento = (de: number, ate: number, fonte: Segmento['fonte'], itemId: string | null = null): Segmento => ({
    inicio: de,
    fim: ate,
    fonte,
    itemId,
    entrada: { tipo: 'corte' },
  });
  const janela = (itemId: string, de: number, ate: number): Linha['janelas'][number] => ({
    itemId,
    inicio: de,
    fim: ate,
    inicioNoAr: de,
    desfecho: 'ok',
  });

  it('só a contingência entre o início da primeira janela e o fim da última, juntando as que se tocam', () => {
    const linha: Linha = {
      janelas: [janela('a', t('10:00'), t('10:30')), janela('b', t('10:50'), t('11:00')), janela('c', t('11:30'), t('12:00'))],
      segmentos: [
        segmento(-Infinity, t('10:00'), { tipo: 'redeMinas' }),
        segmento(t('09:00'), t('09:30'), { tipo: 'contingencia' }),
        segmento(t('10:00'), t('10:30'), { tipo: 'gravado', itemId: 'a', caminho: 'a.mp4' }, 'a'),
        segmento(t('10:30'), t('10:40'), { tipo: 'contingencia' }),
        segmento(t('10:40'), t('10:50'), { tipo: 'contingencia' }, 'a'),
        segmento(t('10:50'), t('11:00'), { tipo: 'live', itemId: 'b', input: 'k' }, 'b'),
        segmento(t('11:00'), t('11:30'), { tipo: 'contingencia' }),
        segmento(t('11:30'), t('12:00'), { tipo: 'gravado', itemId: 'c', caminho: 'c.mp4' }, 'c'),
        segmento(t('12:00'), t('13:00'), { tipo: 'contingencia' }),
      ],
    };
    expect(contingenciasEntreItens(linha)).toEqual([
      { inicio: t('10:30'), fim: t('10:50') },
      { inicio: t('11:00'), fim: t('11:30') },
    ]);
  });

  it('sem contingência ou sem janelas: lista vazia', () => {
    expect(contingenciasEntreItens({ janelas: [], segmentos: [] })).toEqual([]);
    const colados: Linha = {
      janelas: [janela('a', t('10:00'), t('11:00'))],
      segmentos: [segmento(t('10:00'), t('11:00'), { tipo: 'gravado', itemId: 'a', caminho: 'a.mp4' }, 'a')],
    };
    expect(contingenciasEntreItens(colados)).toEqual([]);
  });
});
