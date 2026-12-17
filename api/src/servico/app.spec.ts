import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { Registrador, registradorMudo } from '../adaptadores/registrador';
import { CentralFalsa } from '../adaptadores/testes/central-falsa';
import { EstadoVmix, InputVmix } from '../adaptadores/vmix/estado-vmix';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { ConfigPlayout, lerConfig } from '../runtime/config';
import { segredosDoAmbiente } from '../segredos-do-ambiente';
import { criarApp } from './app';
import { DEPENDENCIAS, DependenciasServico } from './dependencias';
import { EventosService } from './eventos.service';
import { AppDeTeste, criarAppDeTeste, LINHA_DA_CENTRAL_DESLIGADA } from './testes/app-de-teste';

const VERSAO = (JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { version: string }).version;

const TOKEN = '123456:TOKEN-SECRETO';
const CHAT_ID = '-1009876543210';
const URL_SINAL = 'https://monitor.exemplo/ping/CHAVE-SECRETA';

describe('serviço', () => {
  let teste: AppDeTeste | undefined;

  afterEach(async () => {
    await teste?.fechar();
    teste = undefined;
  });

  it('GET /api/saude responde ok', async () => {
    teste = await criarAppDeTeste();
    const res = await teste.http.get('/api/saude');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, versao: VERSAO });
  });

  it('só atende sob o prefixo /api', async () => {
    teste = await criarAppDeTeste();
    expect((await teste.http.get('/saude')).status).toBe(404);
  });

  describe('GET /api/configuracao', () => {
    it('GET /api/configuracao traz avisos { ligada, ambiente }; telegram e sinalDeVida só como "não configurado", para as telas abertas antes da atualização', async () => {
      // A configuração instalada antes da central de avisos, com o token e a URL do monitor ainda nos campos velhos.
      const config = lerConfig({
        vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } },
        telegram: { token: TOKEN, chatId: CHAT_ID },
        sinalDeVida: { url: URL_SINAL },
      });
      const central = new CentralFalsa();
      central.ligada = true;
      central.ambiente = 'teste';
      teste = await criarAppDeTeste({ config, dependencias: { central } });
      const res = await teste.http.get('/api/configuracao');
      expect(res.status).toBe(200);
      for (const segredo of [TOKEN, CHAT_ID, URL_SINAL, 'TOKEN-SECRETO', 'CHAVE-SECRETA']) {
        expect(res.text).not.toContain(segredo);
      }
      // A tela anterior lia telegram.configurado e sinalDeVida.configurado: sem eles, ela quebrava. Valores fixos, mesmo
      // com a configuração antiga preenchida.
      expect(res.body).toEqual({
        ...config,
        avisos: { ligada: true, ambiente: 'teste' },
        telegram: { configurado: false },
        sinalDeVida: { configurado: false },
      });
    });

    it('a central desligada: ligada false e o ambiente padrão, e o resto como está', async () => {
      teste = await criarAppDeTeste();
      const res = await teste.http.get('/api/configuracao');
      expect(res.status).toBe(200);
      expect(res.body.avisos).toEqual({ ligada: false, ambiente: 'producao' });
      expect(res.body.servico).toEqual({ porta: 3200, banco: 'dados/playout.sqlite' });
      expect(res.body.vmix.inputs).toEqual({ redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' });
      expect(res.body.conferencia).toEqual({ semanal: { diaSemana: 5, horario: '18:00' }, espacoMinimoGb: 50 });
    });

    it('monta a resposta pela lista: campo novo da configuração não vaza', async () => {
      const base = lerConfig({
        vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } },
      });
      const config = {
        ...base,
        extra: { segredo: 'NAO-MOSTRAR' },
        telegram: { token: 'TOKEN-123', chatId: '-100999' },
      } as unknown as ConfigPlayout;
      teste = await criarAppDeTeste({ config });

      const res = await teste.http.get('/api/configuracao').expect(200);

      expect(res.body).not.toHaveProperty('extra');
      expect(res.body.telegram).toEqual({ configurado: false });
      for (const segredo of ['TOKEN-123', '-100999', 'NAO-MOSTRAR']) expect(JSON.stringify(res.body)).not.toContain(segredo);
    });

    it('tira usuário e senha da URL do vMix', async () => {
      const config = lerConfig({
        vmix: {
          url: 'http://admin:senha@127.0.0.1:8088',
          inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' },
        },
      });
      teste = await criarAppDeTeste({ config });

      const res = await teste.http.get('/api/configuracao');

      expect(res.body.vmix.url).toBe('http://127.0.0.1:8088');
      expect(res.text).not.toContain('admin');
      expect(res.text).not.toContain('senha');
    });

    it('tira a senha inteira mesmo com @ dentro dela, sem tocar num @ do caminho', async () => {
      const config = lerConfig({
        vmix: {
          url: 'http://admin:p@ss@127.0.0.1:8088',
          inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' },
        },
        ntvGc: { url: 'http://localhost:3100/api/contato@ntv' },
      });
      teste = await criarAppDeTeste({ config });

      const res = await teste.http.get('/api/configuracao');

      expect(res.body.vmix.url).toBe('http://127.0.0.1:8088');
      expect(res.text).not.toContain('ss@');
      expect(res.body.ntvGc.url).toBe('http://localhost:3100/api/contato@ntv');
    });

    it('tira usuário e senha da URL do NTV-GC e deixa a URL sem credenciais como está', async () => {
      const config = lerConfig({
        vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } },
        ntvGc: { url: 'https://gc:segredo@ntv.exemplo:3100/api' },
      });
      teste = await criarAppDeTeste({ config });

      const res = await teste.http.get('/api/configuracao');

      expect(res.body.ntvGc).toEqual({ url: 'https://ntv.exemplo:3100/api' });
      expect(res.body.vmix.url).toBe('http://127.0.0.1:8088');
    });

    it('traz a lista de pastas da mídia e as pastas do vMix', async () => {
      const config = lerConfig({
        vmix: {
          inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' },
          pastaSnapshots: 'C:\\playout\\snapshots',
          pastaGravacoes: 'C:\\playout\\gravacoes',
        },
        midia: { pastas: ['D:\\Programas', 'E:\\Institucionais'] },
      });
      teste = await criarAppDeTeste({ config });

      const res = await teste.http.get('/api/configuracao');

      expect(res.body.midia).toEqual({ ffprobe: 'ffprobe', ffmpeg: 'ffmpeg', pastas: ['D:\\Programas', 'E:\\Institucionais'] });
      expect(res.body.vmix.pastaSnapshots).toBe('C:\\playout\\snapshots');
      expect(res.body.vmix.pastaGravacoes).toBe('C:\\playout\\gravacoes');
    });

    it('traz vmix.reabrir: o bloco da configuração, ou null quando o playout não reabre o vMix', async () => {
      const inputs = { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' };
      const reabrir = { tarefa: 'PlayoutReabrirVmix', programa: 'C:\\Program Files (x86)\\vMix\\vMix64.exe', preset: 'D:\\vMix\\playout.vmix' };
      teste = await criarAppDeTeste({ config: lerConfig({ vmix: { inputs, reabrir: { programa: reabrir.programa, preset: reabrir.preset } } }) });

      expect((await teste.http.get('/api/configuracao')).body.vmix.reabrir).toEqual(reabrir);
      await teste.fechar();

      teste = await criarAppDeTeste({ config: lerConfig({ vmix: { inputs } }) });
      expect((await teste.http.get('/api/configuracao')).body.vmix.reabrir).toBeNull();
    });
  });

  describe('erros respondem { statusCode, message: string[] }', () => {
    it('rota que não existe: 404', async () => {
      teste = await criarAppDeTeste();
      const res = await teste.http.get('/api/nao-existe');
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ statusCode: 404, message: ['rota não encontrada'] });
    });

    it('corpo com JSON malformado: 400', async () => {
      teste = await criarAppDeTeste();
      const res = await teste.http.post('/api/saude').set('Content-Type', 'application/json').send('{ "a": ');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        statusCode: 400,
        message: ['requisição inválida (confira se o corpo é um JSON válido)'],
      });
    });

    it('corpo grande demais: 413', async () => {
      teste = await criarAppDeTeste();
      const res = await teste.http.post('/api/saude').send({ texto: 'x'.repeat(200_000) });
      expect(res.status).toBe(413);
      expect(res.body).toEqual({ statusCode: 413, message: ['corpo da requisição grande demais'] });
    });
  });

  describe('pedido que muda algo só com Content-Type application/json', () => {
    const SO_JSON = { statusCode: 415, message: ['tipo de conteúdo não aceito: envie application/json'] };

    it('POST em text/plain: 415, e a rota nem roda', async () => {
      teste = await criarAppDeTeste();
      const res = await teste.http.post('/api/no-ar/assumir-manual').set('Content-Type', 'text/plain').send('{}');
      expect(res.status).toBe(415);
      expect(res.body).toEqual(SO_JSON);
    });

    it('POST, PUT e DELETE sem Content-Type: 415', async () => {
      teste = await criarAppDeTeste();
      for (const pedido of [
        teste.http.post('/api/no-ar/assumir-manual'),
        teste.http.post('/api/grades/2026-12-12/armar'),
        teste.http.put('/api/modelos/6'),
        teste.http.delete('/api/grades/2026-12-12'),
      ]) {
        const res = await pedido;
        expect(res.status).toBe(415);
        expect(res.body).toEqual(SO_JSON);
      }
    });

    it('formulário (o que uma página de outra origem manda sem perguntar): 415', async () => {
      teste = await criarAppDeTeste();
      const res = await teste.http.post('/api/grades/2026-12-12/gerar').type('form').send({ substituir: 'true' });
      expect(res.status).toBe(415);
      expect(res.body).toEqual(SO_JSON);
    });

    it('application/json, com corpo vazio ou com charset: o pedido segue normalmente', async () => {
      teste = await criarAppDeTeste();
      const nenhumaGrade = { statusCode: 409, message: ['nenhuma grade no ar'] };
      const vazio = await teste.http.post('/api/no-ar/assumir-manual').send({});
      expect(vazio.status).toBe(409);
      expect(vazio.body).toEqual(nenhumaGrade);
      const semCorpo = await teste.http.post('/api/no-ar/retomar').set('Content-Type', 'application/json');
      expect(semCorpo.status).toBe(409);
      expect(semCorpo.body).toEqual(nenhumaGrade);
      const comCharset = await teste.http
        .post('/api/no-ar/assumir-manual')
        .set('Content-Type', 'Application/JSON; charset=utf-8')
        .send('{}');
      expect(comCharset.status).toBe(409);
      expect(comCharset.body).toEqual(nenhumaGrade);
    });

    it('GET e HEAD não precisam de Content-Type', async () => {
      teste = await criarAppDeTeste();
      expect((await teste.http.get('/api/saude')).status).toBe(200);
      expect((await teste.http.head('/api/saude')).status).toBe(200);
    });
  });

  describe('pedido que o navegador diz vir de outra página (Sec-Fetch-Site)', () => {
    const OUTRO_SITE = { statusCode: 403, message: ['pedido de outro site recusado'] };
    const VIDEO = 'D:\\Programas\\Missa\\ep1.mp4';

    /** O serviço com o disco e o ffprobe espionados: `GET /api/arquivos/origem` não pode chegar a eles. */
    async function comDiscoEspiao() {
      const info = jest.fn(async (caminho: string) => ({ caminho, modificadoEm: 1_000, tamanho: 10 }));
      const listar = jest.fn(async () => []);
      const duracaoMs = jest.fn(async () => 60_000);
      teste = await criarAppDeTeste({
        dependencias: { arquivos: { info, listar, espacoLivre: async () => 0 }, midia: { duracaoMs } },
      });
      return { http: teste.http, info, listar, duracaoMs };
    }

    it.each(['cross-site', 'same-site', 'Cross-Site'])(
      '%s: GET /api/arquivos/origem é 403, sem tocar o disco nem o ffprobe',
      async (site) => {
        const { http, info, listar, duracaoMs } = await comDiscoEspiao();
        const res = await http
          .get('/api/arquivos/origem')
          .query({ tipo: 'arquivo', caminho: VIDEO })
          .set('X-Playout', '1')
          .set('Sec-Fetch-Site', site);
        expect(res.status).toBe(403);
        expect(res.body).toEqual(OUTRO_SITE);
        expect(info).not.toHaveBeenCalled();
        expect(listar).not.toHaveBeenCalled();
        expect(duracaoMs).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['same-origin (a própria tela)', 'same-origin'],
      ['none (endereço digitado na barra)', 'none'],
      ['sem o cabeçalho (curl, o ensaio, os testes)', undefined],
    ])('%s: a resposta de sempre', async (_nome, site) => {
      const { http, info, duracaoMs } = await comDiscoEspiao();
      const pedido = http.get('/api/arquivos/origem').query({ tipo: 'arquivo', caminho: VIDEO }).set('X-Playout', '1');
      const res = await (site === undefined ? pedido : pedido.set('Sec-Fetch-Site', site));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ arquivo: { caminho: VIDEO, modificadoEm: 1_000, tamanho: 10 }, duracaoMs: 60_000, antigo: true, erro: null });
      expect(info).toHaveBeenCalledTimes(1);
      expect(duracaoMs).toHaveBeenCalledTimes(1);
    });

    it('vale para toda a API, em qualquer método e com letras maiúsculas; o POST nem chega ao 415', async () => {
      teste = await criarAppDeTeste();
      for (const pedido of [
        teste.http.get('/api/saude'),
        teste.http.get('/API/saude'),
        teste.http.get('/api/nada'),
        teste.http.post('/api/no-ar/assumir-manual').send({}),
        teste.http.post('/api/grades/2026-12-12/gerar').type('form').send({ substituir: 'true' }),
      ]) {
        const res = await pedido.set('Sec-Fetch-Site', 'cross-site');
        expect(res.status).toBe(403);
        expect(res.body).toEqual(OUTRO_SITE);
      }
    });
  });

  describe('rotas de arquivos só com o cabeçalho das telas (X-Playout)', () => {
    const OUTRO_SITE = { statusCode: 403, message: ['pedido de outro site recusado'] };
    const VIDEO = 'D:\\Programas\\Missa\\ep1.mp4';

    /** O serviço com o disco e o ffprobe espionados: sem o cabeçalho, a rota de arquivos não pode chegar a eles. */
    async function comDiscoEspiao() {
      const info = jest.fn(async (caminho: string) => ({ caminho, modificadoEm: 1_000, tamanho: 10 }));
      const listar = jest.fn(async () => []);
      const conteudo = jest.fn(async () => ({ pastas: [], arquivos: [] }));
      const duracaoMs = jest.fn(async () => 60_000);
      teste = await criarAppDeTeste({
        config: { midia: { ffprobe: 'ffprobe', ffmpeg: 'ffmpeg', pastas: ['D:\\Programas'] } },
        dependencias: { arquivos: { info, listar, espacoLivre: async () => 0 }, pastas: { conteudo }, midia: { duracaoMs } },
      });
      return { http: teste.http, info, listar, conteudo, duracaoMs };
    }

    it('GET /api/arquivos sem X-Playout: 403 "pedido de outro site recusado"', async () => {
      const { http } = await comDiscoEspiao();
      const res = await http.get('/api/arquivos');
      expect(res.status).toBe(403);
      expect(res.body).toEqual(OUTRO_SITE);
    });

    it('GET /api/arquivos/origem?... com X-Playout: 1 segue para a rota', async () => {
      const { http, info, duracaoMs } = await comDiscoEspiao();
      const res = await http.get('/api/arquivos/origem').query({ tipo: 'arquivo', caminho: VIDEO }).set('X-Playout', '1');
      expect(res.status).toBe(200); // segue para a rota (não é o 403 do cabeçalho)
      expect(info).toHaveBeenCalledTimes(1);
      expect(duracaoMs).toHaveBeenCalledTimes(1);
    });

    it('GET /api/ARQUIVOS/duracao sem o cabeçalho: 403 (o Express não diferencia maiúsculas nas rotas)', async () => {
      const { http } = await comDiscoEspiao();
      const res = await http.get('/api/ARQUIVOS/duracao').query({ caminho: VIDEO });
      expect(res.status).toBe(403);
      expect(res.body).toEqual(OUTRO_SITE);
    });

    it('X-Playout: 0 conta como sem o cabeçalho: 403', async () => {
      const { http } = await comDiscoEspiao();
      for (const valor of ['0', '', 'true', '11', '1, 1']) {
        const res = await http.get('/api/arquivos').set('X-Playout', valor);
        expect(res.status).toBe(403);
        expect(res.body).toEqual(OUTRO_SITE);
      }
    });

    it('vale também com a barra no fim e em qualquer método', async () => {
      const { http } = await comDiscoEspiao();
      for (const pedido of [
        http.get('/api/arquivos/'),
        http.get('/api/arquivos/origem'),
        http.head('/api/arquivos'),
        http.post('/api/arquivos').send({}),
        http.delete('/api/arquivos/duracao').send({}),
      ]) {
        const res = await pedido;
        expect(res.status).toBe(403);
      }
    });

    it('o cabeçalho não substitui o Sec-Fetch-Site: com X-Playout, o pedido de outro site continua recusado', async () => {
      const { http, listar } = await comDiscoEspiao();
      const res = await http.get('/api/arquivos').set('X-Playout', '1').set('Sec-Fetch-Site', 'cross-site');
      expect(res.status).toBe(403);
      expect(res.body).toEqual(OUTRO_SITE);
      expect(listar).not.toHaveBeenCalled();
    });

    it('GET /api/no-ar e GET /api/arquivosx sem o cabeçalho não são barrados por ele', async () => {
      const { http } = await comDiscoEspiao();
      const noAr = await http.get('/api/no-ar');
      expect(noAr.status).toBe(200);
      const outra = await http.get('/api/arquivosx');
      expect(outra.status).toBe(404);
      expect(outra.body).toEqual({ statusCode: 404, message: ['rota não encontrada'] });
      expect((await http.get('/api/saude')).status).toBe(200);
    });

    it('sem o cabeçalho, a rota de arquivos não toca o disco nem o ffprobe', async () => {
      const { http, info, listar, conteudo, duracaoMs } = await comDiscoEspiao();
      await http.get('/api/arquivos').query({ pasta: 'D:\\Programas' }).expect(403);
      await http.get('/api/arquivos/duracao').query({ caminho: VIDEO }).expect(403);
      await http.get('/api/arquivos/origem').query({ tipo: 'arquivo', caminho: VIDEO }).expect(403);
      expect(info).not.toHaveBeenCalled();
      expect(listar).not.toHaveBeenCalled();
      expect(conteudo).not.toHaveBeenCalled();
      expect(duracaoMs).not.toHaveBeenCalled();
    });
  });

  describe('eventos', () => {
    it('registrar e ler em ordem', async () => {
      teste = await criarAppDeTeste();
      const eventos = teste.app.get(EventosService);
      await eventos.registrar({ data: '2026-12-12', em: 3000, tipo: 'manual', texto: 'terceiro' });
      await eventos.registrar({ data: '2026-12-12', em: 1000, tipo: 'aviso', chave: 'item-1:falhou', texto: 'primeiro' });
      await eventos.registrar({ data: '2026-12-13', em: 500, tipo: 'armar', texto: 'outro dia' });
      await eventos.registrar({ data: '2026-12-12', em: 2000, tipo: 'edicao', texto: 'segundo, inserido antes' });
      await eventos.registrar({ data: '2026-12-12', em: 2000, tipo: 'retomar', texto: 'segundo, inserido depois' });

      const doDia = await eventos.daData('2026-12-12');
      expect(doDia.map((e) => e.texto)).toEqual([
        'primeiro',
        'segundo, inserido antes',
        'segundo, inserido depois',
        'terceiro',
      ]);
      expect(doDia[0]).toEqual({
        id: expect.any(Number),
        data: '2026-12-12',
        em: 1000,
        tipo: 'aviso',
        chave: 'item-1:falhou',
        texto: 'primeiro',
      });
      expect((await eventos.daData('2026-12-13')).map((e) => e.texto)).toEqual(['outro dia']);
      expect(await eventos.daData('2026-12-14')).toEqual([]);
    });

    it('"em" volta como número (epoch ms em integer), sem chave volta null', async () => {
      teste = await criarAppDeTeste();
      const eventos = teste.app.get(EventosService);
      const em = Date.parse('2026-12-12T14:30:00-03:00');
      await eventos.registrar({ data: '2026-12-12', em, tipo: 'agenda', texto: 'conferência semanal' });
      const [evento] = await eventos.daData('2026-12-12');
      expect(typeof evento.em).toBe('number');
      expect(evento.em).toBe(em);
      expect(evento.chave).toBeNull();
    });

    it('existeChave', async () => {
      teste = await criarAppDeTeste();
      const eventos = teste.app.get(EventosService);
      expect(await eventos.existeChave('conferencia:2026-12-11')).toBe(false);
      const chave = 'conferencia:2026-12-11';
      await eventos.registrar({ data: '2026-12-11', em: 1, tipo: 'conferencia', chave, texto: 'ok' });
      await eventos.registrar({ data: '2026-12-11', em: 2, tipo: 'manual', texto: 'sem chave' });
      expect(await eventos.existeChave(chave)).toBe(true);
      expect(await eventos.existeChave('conferencia:2026-12-12')).toBe(false);
    });
  });

  describe('GET /api/vmix/fixos', () => {
    const input = (number: number, key: string, title: string): InputVmix => ({
      key,
      number,
      title,
      type: 'Capture',
      state: 'Running',
      posicaoMs: 0,
      duracaoMs: 0,
      meterF1: 0,
      meterF2: 0,
    });
    const vmix = (...inputs: InputVmix[]): EstadoVmix => ({
      versao: '29.0.0.0',
      edicao: 'Pro',
      inputs,
      ativo: null,
      externo: false,
      gravando: false,
    });
    const comInputs = (redeMinas: string, contingencia: string, telaSeguranca: string): ConfigPlayout =>
      lerConfig({ vmix: { inputs: { redeMinas, contingencia, telaSeguranca } } });

    it('os três inputs fixos, na ordem, com o número e o título que o vMix tem', async () => {
      const vmixEstado = jest.fn(async () => vmix(input(3, 'KEY-TELA', 'TELA'), input(2, 'KEY-RM', 'Rede Minas')));
      teste = await criarAppDeTeste({ dependencias: { vmixEstado } });

      const res = await teste.http.get('/api/vmix/fixos').expect(200);

      expect(res.body).toEqual([
        { papel: 'redeMinas', ref: '2', numero: 2, titulo: 'Rede Minas', problema: null },
        {
          papel: 'contingencia',
          ref: 'CONTINGENCIA',
          numero: null,
          titulo: null,
          problema: 'não achei o input "CONTINGENCIA" no vMix',
        },
        { papel: 'telaSeguranca', ref: 'TELA', numero: 3, titulo: 'TELA', problema: null },
      ]);
      expect(vmixEstado).toHaveBeenCalledTimes(1);
    });

    it('acha pelo número, pela key ou pelo título (sem diferença de maiúsculas e espaços), como o resto do serviço', async () => {
      const vmixEstado = async (): Promise<EstadoVmix> =>
        vmix(input(1, 'KEY-RM', 'Rede  Minas'), input(2, 'KEY-CONT', 'Contingência'), input(7, 'KEY-TELA', 'Tela'));
      teste = await criarAppDeTeste({
        config: comInputs('rede minas', 'KEY-CONT', '7'),
        dependencias: { vmixEstado },
      });

      const res = await teste.http.get('/api/vmix/fixos').expect(200);

      expect(res.body).toEqual([
        { papel: 'redeMinas', ref: 'rede minas', numero: 1, titulo: 'Rede  Minas', problema: null },
        { papel: 'contingencia', ref: 'KEY-CONT', numero: 2, titulo: 'Contingência', problema: null },
        { papel: 'telaSeguranca', ref: '7', numero: 7, titulo: 'Tela', problema: null },
      ]);
    });

    it('input fixo com título PO·: o número e o título aparecem e o problema diz o que fazer', async () => {
      const titulo = 'PO·G:jornal·0123abcd';
      const vmixEstado = async (): Promise<EstadoVmix> =>
        vmix(input(2, 'KEY-RM', 'Rede Minas'), input(3, 'KEY-PO', titulo), input(4, 'KEY-TELA', 'TELA'));
      teste = await criarAppDeTeste({ config: comInputs('2', '3', 'TELA'), dependencias: { vmixEstado } });

      const res = await teste.http.get('/api/vmix/fixos').expect(200);

      expect(res.body[1]).toEqual({
        papel: 'contingencia',
        ref: '3',
        numero: 3,
        titulo,
        problema: `o input 3 "${titulo}" tem título começando por "PO·", que é só dos inputs que o playout cria e apaga; renomeie-o no vMix`,
      });
      expect(res.body[0].problema).toBeNull();
      expect(res.body[2].problema).toBeNull();
    });

    it('vMix sem nenhum input: os três com o problema, nenhum com número', async () => {
      teste = await criarAppDeTeste({ dependencias: { vmixEstado: async () => vmix() } });

      const res = await teste.http.get('/api/vmix/fixos').expect(200);

      expect(res.body).toEqual([
        { papel: 'redeMinas', ref: '2', numero: null, titulo: null, problema: 'não achei o input "2" no vMix' },
        {
          papel: 'contingencia',
          ref: 'CONTINGENCIA',
          numero: null,
          titulo: null,
          problema: 'não achei o input "CONTINGENCIA" no vMix',
        },
        {
          papel: 'telaSeguranca',
          ref: 'TELA',
          numero: null,
          titulo: null,
          problema: 'não achei o input "TELA" no vMix',
        },
      ]);
    });

    it('com o vMix fora: 422, como GET /api/vmix/inputs', async () => {
      const vmixEstado = async (): Promise<EstadoVmix> => {
        throw new Error('vMix estado: ECONNREFUSED (connect ECONNREFUSED 127.0.0.1:8088)');
      };
      teste = await criarAppDeTeste({ dependencias: { vmixEstado } });

      const fixos = await teste.http.get('/api/vmix/fixos').expect(422);
      const inputs = await teste.http.get('/api/vmix/inputs').expect(422);

      expect(fixos.body).toEqual({
        statusCode: 422,
        message: ['vMix não respondeu (vMix estado: ECONNREFUSED (connect ECONNREFUSED 127.0.0.1:8088))'],
      });
      expect(fixos.body).toEqual(inputs.body);
    });
  });

  describe('GET /api/servicos', () => {
    it('GET /api/servicos traz avisos com ok, texto e motivo', async () => {
      const central = new CentralFalsa();
      central.ligada = true;
      central.situacao = { situacao: 'semResposta', desde: Date.parse('2026-12-10T10:47:00-03:00') };
      teste = await criarAppDeTeste({ dependencias: { central } });

      const res = await teste.http.get('/api/servicos');

      expect(res.status).toBe(200);
      expect(res.body.avisos).toEqual({
        ok: false,
        texto: 'sem resposta desde 10h47',
        motivo: 'sem internet, proxy errado ou a central fora; os relatos esperam (até 100)',
      });
      expect(res.body).toHaveProperty('telegram', null);
    });

    it('telegram sempre null, para as telas abertas antes da atualização, mesmo com o telegram na configuração antiga', async () => {
      const config = lerConfig({
        vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } },
        telegram: { token: TOKEN, chatId: CHAT_ID },
        sinalDeVida: { url: URL_SINAL },
      });
      teste = await criarAppDeTeste({ config });

      const res = await teste.http.get('/api/servicos');

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('telegram', null);
      for (const segredo of [TOKEN, CHAT_ID, URL_SINAL]) expect(res.text).not.toContain(segredo);
    });
  });

  describe('criarApp', () => {
    it('a AVISOS_CHAVE e o proxy entram nos segredos do filtro: um 500 com eles no texto loga e relata ***', async () => {
      const CHAVE = 'ntv_CHAVE-SECRETA-DA-CENTRAL';
      const PROXY = 'http://usuario:SENHA%40DO-PROXY@proxy.emissora:3128';
      // A senha como um cliente HTTP a manda (decodificada), que é como ela pode aparecer num erro.
      const SENHA = 'SENHA@DO-PROXY';
      const linhas: string[] = [];
      const log: Registrador = { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) };
      const central = new CentralFalsa();
      const config = lerConfig({ vmix: { inputs: { redeMinas: '2', contingencia: 'C', telaSeguranca: 'T' } } });
      // Uma porta onde nada responde: nenhum pedido sai neste teste, e se saísse não chegaria a lugar nenhum.
      const app = await criarApp({
        config,
        banco: ':memory:',
        lacos: false,
        avisos: { url: 'http://127.0.0.1:9', chave: ` ${CHAVE} ` },
        segredos: [...segredosDoAmbiente({ HTTPS_PROXY: PROXY }), '  '],
        dependencias: { log, central },
      });
      try {
        jest
          .spyOn(app.get(ConferenciaService), 'servicos')
          .mockRejectedValue(new Error(`a central (${CHAVE}) não respondeu pelo proxy ${PROXY} (senha ${SENHA})`));

        const res = await request(app.getHttpServer()).get('/api/servicos');

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ statusCode: 500, message: ['erro interno do serviço'] });
        expect(linhas).toContain(
          'Erro interno em GET /api/servicos: Error: a central (***) não respondeu pelo proxy *** (senha ***)',
        );
        // O relato à central, pelo filtro de verdade do criarApp: o mesmo texto, com os três trocados.
        expect(central.falhas).toHaveLength(1);
        expect(central.falhas[0].detalhe).toContain('Error: a central (***) não respondeu pelo proxy *** (senha ***)');
        for (const segredo of [CHAVE, PROXY, SENHA, 'SENHA%40DO-PROXY', 'DO-PROXY']) {
          expect(linhas.join('\n')).not.toContain(segredo);
          expect(JSON.stringify(central.falhas)).not.toContain(segredo);
        }
      } finally {
        await app.close();
      }
    });

    it('sem as opções da central (os testes, o serviço sem AVISOS_URL): desligada, e a partida diz isso numa linha', async () => {
      const linhas: string[] = [];
      const config = lerConfig({ vmix: { inputs: { redeMinas: '2', contingencia: 'C', telaSeguranca: 'T' } } });
      const app = await criarApp({
        config,
        banco: ':memory:',
        lacos: false,
        dependencias: { log: { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) } },
      });
      try {
        expect(linhas).toEqual([LINHA_DA_CENTRAL_DESLIGADA]);
        const { central } = app.get<DependenciasServico>(DEPENDENCIAS);
        expect(central.ligada).toBe(false);
        expect(central.estado()).toEqual({ situacao: 'desligada' });
        const res = await request(app.getHttpServer()).get('/api/configuracao');
        expect(res.body.avisos).toEqual({ ligada: false, ambiente: 'producao' });
      } finally {
        await app.close();
      }
    });

    it('com as opções da central: ligada, no ambiente dado, sem a linha de desligada', async () => {
      const linhas: string[] = [];
      const config = lerConfig({ vmix: { inputs: { redeMinas: '2', contingencia: 'C', telaSeguranca: 'T' } } });
      const app = await criarApp({
        config,
        banco: ':memory:',
        lacos: false,
        avisos: { url: 'http://127.0.0.1:9', chave: 'ntv_chave-do-teste', ambiente: 'teste' },
        dependencias: { log: { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) } },
      });
      try {
        expect(linhas).toEqual([]);
        const res = await request(app.getHttpServer()).get('/api/configuracao');
        expect(res.body.avisos).toEqual({ ligada: true, ambiente: 'teste' });
        expect(res.text).not.toContain('ntv_chave-do-teste');
        expect(res.text).not.toContain('127.0.0.1:9');
      } finally {
        await app.close();
      }
    });

    it('devolve o app iniciado, sem ouvir porta', async () => {
      teste = await criarAppDeTeste();
      expect(teste.app.getHttpServer().listening).toBe(false);
    });

    it('banco que não abre: a promessa falha sem tentar de novo (nenhuma espera de 10 s entre tentativas)', async () => {
      const config = lerConfig({ vmix: { inputs: { redeMinas: '2', contingencia: 'C', telaSeguranca: 'T' } } });
      const inicio = Date.now();
      // Uma pasta no lugar do arquivo: o SQLite não abre.
      const abrir = criarApp({ config, banco: __dirname, lacos: false, dependencias: { log: registradorMudo } });
      // O erro é o `SqliteError` do better-sqlite3, e não um `toThrow`: o addon nativo fica, no processo do Jest, com a
      // classe do primeiro arquivo de teste que o carregou, e aqui ele pode não ser `instanceof Error` (outro "realm").
      await expect(abrir).rejects.toMatchObject({ code: 'SQLITE_CANTOPEN' });
      // Uma segunda tentativa só viria depois do `retryDelay` de 10 s: bem abaixo disso, nem com a máquina carregada
      // (a partida do Nest leva bem menos), o tempo mede só se houve espera.
      expect(Date.now() - inicio).toBeLessThan(8000);
    }, 15_000);

    it('dependências trocadas valem: o relógio e o log do teste', async () => {
      const linhas: string[] = [];
      teste = await criarAppDeTeste({
        agora: '2026-12-10T12:00:00-03:00',
        dependencias: { log: { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) } },
      });
      const dependencias = teste.app.get<DependenciasServico>(DEPENDENCIAS);
      expect(dependencias.relogio()).toBe(Date.parse('2026-12-10T12:00:00-03:00'));
      teste.relogio.avancar(90_000);
      expect(dependencias.relogio()).toBe(Date.parse('2026-12-10T12:01:30-03:00'));
      expect(teste.relogio.agora).toBe(Date.parse('2026-12-10T12:01:30-03:00'));
      expect(new Date(teste.relogio.agora).getUTCDay()).toBe(4); // uma quinta
      dependencias.log.info('um aviso');
      expect(linhas).toEqual(['um aviso']);
    });
  });
});
