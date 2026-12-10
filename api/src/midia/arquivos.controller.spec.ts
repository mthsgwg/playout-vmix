import request from 'supertest';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { discoFalso, midiaFalsa } from '../servico/testes/disco-falso';
import { InfoArquivo } from './arquivos';

const W = ['D:\\Programas', 'E:\\Institucionais'];
const MISSA = 'D:\\Programas\\Missa';
const MIN = 60_000;
const EP1 = Date.parse('2026-12-05T08:00:00-03:00');
const EP2 = Date.parse('2026-12-12T08:00:00-03:00');

/** Os pedidos como as telas os mandam: toda rota de arquivos exige `X-Playout: 1` (o 403 sem ele é testado em `app.spec.ts`). */
const dasTelas = (t: AppDeTeste) => request.agent(t.app.getHttpServer()).set('X-Playout', '1');

const arq = (caminho: string, modificadoEm: number, tamanho = 1000): InfoArquivo => ({ caminho, modificadoEm, tamanho });

describe('rotas de arquivos', () => {
  let pastas: Record<string, InfoArquivo[]>;
  let disco: ReturnType<typeof discoFalso>;
  let midia: ReturnType<typeof midiaFalsa>;
  let teste: AppDeTeste;
  let http: ReturnType<typeof dasTelas>;

  beforeEach(async () => {
    pastas = {
      'D:\\Programas': [],
      [MISSA]: [arq(`${MISSA}\\ep1.mp4`, EP1, 900), arq(`${MISSA}\\ep2.mp4`, EP2), arq(`${MISSA}\\leia-me.txt`, EP2, 10)],
      'E:\\Institucionais': [],
    };
    disco = discoFalso(pastas);
    midia = midiaFalsa({ [`${MISSA}\\corrompido.mp4`]: -1 });
    teste = await criarAppDeTeste({
      config: { midia: { ffprobe: 'ffprobe', ffmpeg: 'ffmpeg', pastas: W } },
      dependencias: { arquivos: disco, pastas: disco, midia },
    });
    http = dasTelas(teste);
  });

  afterEach(() => teste.fechar());

  describe('GET /api/arquivos', () => {
    it('sem pasta: as raízes', async () => {
      expect((await http.get('/api/arquivos').expect(200)).body).toEqual({ pasta: null, acima: null, pastas: W, videos: [] });
    });

    it('sem raízes configuradas: lista vazia', async () => {
      const vazio = await criarAppDeTeste({ dependencias: { arquivos: disco, pastas: disco, midia } });
      try {
        expect((await dasTelas(vazio).get('/api/arquivos').expect(200)).body).toEqual({ pasta: null, acima: null, pastas: [], videos: [] });
      } finally {
        await vazio.fechar();
      }
    });

    it('com pasta: subpastas e vídeos, o mais novo primeiro e marcado', async () => {
      const raiz = (await http.get('/api/arquivos').query({ pasta: 'D:\\Programas' }).expect(200)).body;
      expect(raiz).toEqual({ pasta: 'D:\\Programas', acima: null, pastas: [MISSA], videos: [] });

      const missa = (await http.get('/api/arquivos').query({ pasta: MISSA }).expect(200)).body;
      expect(missa.pasta).toBe(MISSA);
      expect(missa.acima).toBe('D:\\Programas');
      expect(missa.pastas).toEqual([]);
      expect(missa.videos.map((v: { nome: string; maisNovo: boolean; duracaoMs: number | null }) => [v.nome, v.maisNovo, v.duracaoMs])).toEqual([
        ['ep2.mp4', true, null],
        ['ep1.mp4', false, null],
      ]);
      expect(missa.videos[1]).toEqual({
        caminho: `${MISSA}\\ep1.mp4`,
        nome: 'ep1.mp4',
        modificadoEm: EP1,
        tamanho: 900,
        duracaoMs: null,
        maisNovo: false,
      });
    });

    it('listar não lê duração: o ffprobe só roda pelas outras rotas', async () => {
      await http.get('/api/arquivos').query({ pasta: MISSA }).expect(200);
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it('no empate de data, o de nome maior vem primeiro e é o mais novo (como o escolherEpisodio)', async () => {
      pastas[MISSA].push(arq(`${MISSA}\\ep3.mp4`, EP2), arq(`${MISSA}\\EP0.MOV`, EP2));
      const videos = (await http.get('/api/arquivos').query({ pasta: MISSA }).expect(200)).body.videos;
      expect(videos.map((v: { nome: string; maisNovo: boolean }) => [v.nome, v.maisNovo])).toEqual([
        ['ep3.mp4', true],
        ['ep2.mp4', false],
        ['EP0.MOV', false],
        ['ep1.mp4', false],
      ]);
    });

    it('a pasta pedida sai normalizada, com barra no fim e ".." resolvidos', async () => {
      const res = (await http.get('/api/arquivos').query({ pasta: 'D:/Programas/Missa/../Missa/' }).expect(200)).body;
      expect(res.pasta).toBe(MISSA);
    });

    it('duração lida aparece na listagem', async () => {
      await http.get('/api/arquivos/duracao').query({ caminho: `${MISSA}\\ep2.mp4` }).expect(200, { duracaoMs: 30 * MIN });
      const missa = (await http.get('/api/arquivos').query({ pasta: MISSA }).expect(200)).body;
      expect(missa.videos[0].duracaoMs).toBe(30 * MIN);
      expect(missa.videos[1].duracaoMs).toBeNull();
    });

    it('arquivo trocado (outra data ou tamanho) perde a duração guardada', async () => {
      await http.get('/api/arquivos/duracao').query({ caminho: `${MISSA}\\ep2.mp4` }).expect(200);
      pastas[MISSA][1] = arq(`${MISSA}\\ep2.mp4`, EP2 + 1000, 2000);
      const missa = (await http.get('/api/arquivos').query({ pasta: MISSA }).expect(200)).body;
      expect(missa.videos[0].duracaoMs).toBeNull();
    });

    it.each(['D:\\Programas\\..\\Windows', 'C:\\Windows', 'D:\\Programas2', 'D:\\', 'Programas', 'd:/programas/../..'])(
      'fora das raízes: 403 (%j)',
      async (pasta) => {
        const res = await http.get('/api/arquivos').query({ pasta }).expect(403);
        expect(res.body.statusCode).toBe(403);
        expect(res.body.message[0]).toContain('fora das pastas liberadas');
        expect(res.body.message[0]).toContain(`a pasta "${pasta}"`);
      },
    );

    it('pasta que não existe: 404', async () => {
      const res = await http.get('/api/arquivos').query({ pasta: 'D:\\Programas\\Nada' }).expect(404);
      expect(res.body.message).toEqual(['a pasta "D:\\Programas\\Nada" não existe']);
    });

    it.each(['EACCES', 'EPERM'])('pasta sem permissão (%s): 403 com o nome da pasta, sem erro no log', async (code) => {
      const linhas: string[] = [];
      const comLog = await criarAppDeTeste({
        config: { midia: { ffprobe: 'ffprobe', ffmpeg: 'ffmpeg', pastas: W } },
        dependencias: { arquivos: disco, pastas: disco, midia, log: { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) } },
      });
      try {
        jest
          .spyOn(disco, 'conteudo')
          .mockRejectedValueOnce(Object.assign(new Error(`${code}: operation not permitted, scandir '${MISSA}'`), { code }));
        const res = await dasTelas(comLog).get('/api/arquivos').query({ pasta: MISSA }).expect(403);
        expect(res.body).toEqual({ statusCode: 403, message: [`sem permissão para abrir a pasta "${MISSA}"`] });
        expect(linhas).toEqual([]);
      } finally {
        await comLog.fechar();
      }
    });

    it('erro do disco que não é "não existe" nem falta de permissão continua 500', async () => {
      jest.spyOn(disco, 'conteudo').mockRejectedValueOnce(Object.assign(new Error('EIO: i/o error, scandir'), { code: 'EIO' }));
      await http.get('/api/arquivos').query({ pasta: MISSA }).expect(500);
    });

    it('pasta vazia ou repetida: 400 com o nome do parâmetro', async () => {
      expect((await http.get('/api/arquivos').query({ pasta: '' }).expect(400)).body.message[0]).toContain('pasta: ');
      expect((await http.get('/api/arquivos?pasta=a&pasta=b').expect(400)).body.message[0]).toContain('pasta: ');
    });
  });

  describe('GET /api/arquivos/duracao', () => {
    it('lê pelo ffprobe e guarda: a segunda vez não lê de novo', async () => {
      const caminho = `${MISSA}\\ep1.mp4`;
      await http.get('/api/arquivos/duracao').query({ caminho }).expect(200, { duracaoMs: 30 * MIN });
      await http.get('/api/arquivos/duracao').query({ caminho }).expect(200, { duracaoMs: 30 * MIN });
      expect(midia.duracaoMs).toHaveBeenCalledTimes(1);
      expect(midia.duracaoMs).toHaveBeenCalledWith(caminho);
    });

    it('fora das raízes: 403', async () => {
      const res = await http.get('/api/arquivos/duracao').query({ caminho: 'C:\\Windows\\video.mp4' }).expect(403);
      expect(res.body.message[0]).toContain('fora das pastas liberadas');
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it('não é vídeo: 400', async () => {
      const res = await http.get('/api/arquivos/duracao').query({ caminho: `${MISSA}\\leia-me.txt` }).expect(400);
      expect(res.body.message).toEqual(['"leia-me.txt" não é um vídeo']);
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it('vídeo que não existe: 404', async () => {
      const caminho = `${MISSA}\\sumiu.mp4`;
      const res = await http.get('/api/arquivos/duracao').query({ caminho }).expect(404);
      expect(res.body.message).toEqual([`o arquivo "${caminho}" não existe`]);
    });

    it('só o "não existe" (ENOENT) é 404: a leitura que falha por outro motivo é 422, em português', async () => {
      const caminho = `${MISSA}\\ep1.mp4`;
      const falhar = (erro: Error) => jest.spyOn(disco, 'info').mockRejectedValueOnce(erro);

      falhar(Object.assign(new Error(`EACCES: permission denied, stat '${caminho}'`), { code: 'EACCES' }));
      const semPermissao = await http.get('/api/arquivos/duracao').query({ caminho }).expect(422);
      expect(semPermissao.body.message).toEqual(['sem permissão para ler "ep1.mp4"']);

      falhar(new Error(`"${caminho}" não é um arquivo`));
      const pasta = await http.get('/api/arquivos/duracao').query({ caminho }).expect(422);
      expect(pasta.body.message).toEqual([`não deu para ler "ep1.mp4": "${caminho}" não é um arquivo`]);
      expect(midia.duracaoMs).not.toHaveBeenCalled();
    });

    it('ffprobe que falha: 422 com o motivo, e nada guardado', async () => {
      const caminho = `${MISSA}\\corrompido.mp4`;
      pastas[MISSA].push(arq(caminho, EP2));
      const res = await http.get('/api/arquivos/duracao').query({ caminho }).expect(422);
      expect(res.body.message).toEqual(['não deu para ler a duração de "corrompido.mp4": arquivo corrompido']);
      const missa = (await http.get('/api/arquivos').query({ pasta: MISSA }).expect(200)).body;
      expect(missa.videos.map((v: { duracaoMs: number | null }) => v.duracaoMs)).toEqual([null, null, null]);
    });

    it('sem caminho ou vazio: 400 com o nome do parâmetro', async () => {
      expect((await http.get('/api/arquivos/duracao').expect(400)).body.message[0]).toContain('caminho: ');
      expect((await http.get('/api/arquivos/duracao').query({ caminho: '  ' }).expect(400)).body.message[0]).toContain('caminho: ');
    });

    it('dois pedidos ao mesmo tempo: um ffprobe por vez', async () => {
      let lendo = 0;
      let maisDeUmaVez = 0;
      let solta!: () => void;
      const presa = new Promise<void>((resolver) => {
        solta = resolver;
      });
      midia.duracaoMs.mockImplementation(async () => {
        lendo++;
        maisDeUmaVez = Math.max(maisDeUmaVez, lendo);
        await presa;
        lendo--;
        return 5 * MIN;
      });

      const pedidos = [`${MISSA}\\ep1.mp4`, `${MISSA}\\ep2.mp4`].map((caminho) =>
        http
          .get('/api/arquivos/duracao')
          .query({ caminho })
          .then((res) => res),
      );
      try {
        // Os dois já estão no serviço e o primeiro está preso no ffprobe: o segundo espera a vez.
        await esperarAte(() => midia.duracaoMs.mock.calls.length >= 1);
        await new Promise((resolver) => setTimeout(resolver, 50));
        expect(midia.duracaoMs).toHaveBeenCalledTimes(1);
      } finally {
        // Solta a leitura presa também se o teste falhou: senão o `fechar` do serviço esperaria os pedidos para sempre.
        solta();
      }
      const respostas = await Promise.all(pedidos);
      expect(respostas.map((r) => [r.status, r.body])).toEqual([
        [200, { duracaoMs: 5 * MIN }],
        [200, { duracaoMs: 5 * MIN }],
      ]);
      expect(midia.duracaoMs).toHaveBeenCalledTimes(2);
      expect(maisDeUmaVez).toBe(1);
    });
  });

  describe('GET /api/arquivos/origem', () => {
    const origem = (consulta: Record<string, string>) => http.get('/api/arquivos/origem').query(consulta);

    it('pasta: o mais novo, com duração e antigo', async () => {
      const res = await origem({ tipo: 'pasta', caminho: MISSA, data: '2026-12-12' }).expect(200);
      expect(res.body).toEqual({
        arquivo: { caminho: `${MISSA}\\ep2.mp4`, modificadoEm: EP2, tamanho: 1000 },
        duracaoMs: 30 * MIN,
        antigo: false,
        erro: null,
      });
    });

    it('pasta: o episódio com mais de 7 dias na data da grade vem como antigo', async () => {
      pastas[MISSA].splice(1, 1);
      const res = await origem({ tipo: 'pasta', caminho: MISSA, data: '2026-12-20' }).expect(200);
      expect(res.body).toMatchObject({ arquivo: { caminho: `${MISSA}\\ep1.mp4` }, antigo: true, erro: null });
    });

    it('sem data, vale hoje (a data do relógio do serviço)', async () => {
      // O relógio do teste marca 10/12/2026: o ep1 (05/12) tem 5 dias, e com a data de 20/12 passaria dos 7.
      pastas[MISSA].splice(1, 1);
      expect((await origem({ tipo: 'pasta', caminho: MISSA }).expect(200)).body.antigo).toBe(false);
      teste.relogio.avancar(10 * 86_400_000);
      expect((await origem({ tipo: 'pasta', caminho: MISSA }).expect(200)).body.antigo).toBe(true);
    });

    it('arquivo: o arquivo, com a duração', async () => {
      const res = await origem({ tipo: 'arquivo', caminho: `${MISSA}\\ep1.mp4`, data: '2026-12-12' }).expect(200);
      expect(res.body).toEqual({
        arquivo: { caminho: `${MISSA}\\ep1.mp4`, modificadoEm: EP1, tamanho: 900 },
        duracaoMs: 30 * MIN,
        antigo: false,
        erro: null,
      });
    });

    it('a duração lida pela prévia fica no cache e aparece na listagem', async () => {
      await origem({ tipo: 'pasta', caminho: MISSA }).expect(200);
      const missa = (await http.get('/api/arquivos').query({ pasta: MISSA }).expect(200)).body;
      expect(missa.videos[0].duracaoMs).toBe(30 * MIN);
    });

    it('aceita caminho fora das pastas liberadas, como a prévia da grade', async () => {
      pastas['C:\\Avulsos'] = [arq('C:\\Avulsos\\vinheta.mp4', EP2, 77)];
      const res = await origem({ tipo: 'pasta', caminho: 'C:\\Avulsos' }).expect(200);
      expect(res.body).toMatchObject({ arquivo: { caminho: 'C:\\Avulsos\\vinheta.mp4', tamanho: 77 }, erro: null });
    });

    it('pasta sem vídeo: erro, sem arquivo', async () => {
      const res = await origem({ tipo: 'pasta', caminho: 'D:\\Programas' }).expect(200);
      expect(res.body).toEqual({ arquivo: null, duracaoMs: null, antigo: false, erro: 'a pasta "D:\\Programas" não tem nenhum vídeo' });
    });

    it('pasta que não existe: erro, sem arquivo', async () => {
      const res = await origem({ tipo: 'pasta', caminho: 'D:\\Nada' }).expect(200);
      expect(res.body).toEqual({ arquivo: null, duracaoMs: null, antigo: false, erro: 'a pasta "D:\\Nada" não existe' });
    });

    it('arquivo que não existe: erro, sem arquivo', async () => {
      const res = await origem({ tipo: 'arquivo', caminho: 'D:\\Nada.mp4' }).expect(200);
      expect(res.body).toEqual({ arquivo: null, duracaoMs: null, antigo: false, erro: 'o arquivo "D:\\Nada.mp4" não existe' });
    });

    it('ffprobe que falha: o arquivo achado, sem duração, com o motivo', async () => {
      const caminho = `${MISSA}\\corrompido.mp4`;
      pastas[MISSA].push(arq(caminho, EP2 + 1000, 5));
      const res = await origem({ tipo: 'pasta', caminho: MISSA, data: '2026-12-12' }).expect(200);
      expect(res.body).toEqual({
        arquivo: { caminho, modificadoEm: EP2 + 1000, tamanho: 5 },
        duracaoMs: null,
        antigo: false,
        erro: 'arquivo corrompido',
      });
    });

    it('tipo, caminho ou data inválidos: 400 com o nome do parâmetro', async () => {
      const recusa = async (consulta: Record<string, string>, comeco: string) =>
        expect((await origem(consulta).expect(400)).body.message[0]).toMatch(new RegExp(`^${comeco}`));
      await recusa({ tipo: 'disco', caminho: MISSA }, 'tipo: ');
      await recusa({ caminho: MISSA }, 'tipo: ');
      await recusa({ tipo: 'pasta' }, 'caminho: ');
      await recusa({ tipo: 'pasta', caminho: MISSA, data: '2026-13-01' }, 'data: ');
      await recusa({ tipo: 'pasta', caminho: MISSA, data: '' }, 'data: ');
    });
  });
});

/** Espera a condição ficar verdadeira (até 2 s), olhando a cada 5 ms. */
async function esperarAte(condicao: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !condicao(); i++) await new Promise((resolver) => setTimeout(resolver, 5));
  expect(condicao()).toBe(true);
}
