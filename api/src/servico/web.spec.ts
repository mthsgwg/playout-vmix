import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { AppDeTeste, criarAppDeTeste } from './testes/app-de-teste';

const INDEX = '<!doctype html><html><body><div id="root"></div><script src="/assets/app.js"></script></body></html>';
const SCRIPT = 'console.log("tela");';

describe('a web servida pelo serviço', () => {
  const pastas: string[] = [];
  let teste: AppDeTeste | undefined;

  /** Uma pasta temporária, apagada ao fim de cada teste. */
  function pastaTemporaria(): string {
    const pasta = mkdtempSync(join(tmpdir(), 'playout-web-'));
    pastas.push(pasta);
    return pasta;
  }

  /** O `dist` de uma web mínima: o `index.html` e um arquivo em `assets/`. */
  function webCompleta(): string {
    const pasta = pastaTemporaria();
    writeFileSync(join(pasta, 'index.html'), INDEX);
    mkdirSync(join(pasta, 'assets'));
    writeFileSync(join(pasta, 'assets', 'app.js'), SCRIPT);
    return pasta;
  }

  /** O serviço com a web em `web`; o log vai para `linhas`. */
  async function subir(web: string | null | undefined, linhas: string[] = []): Promise<AppDeTeste> {
    teste = await criarAppDeTeste({
      web,
      dependencias: { log: { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) } },
    });
    return teste;
  }

  afterEach(async () => {
    await teste?.fechar();
    teste = undefined;
    for (const pasta of pastas.splice(0)) rmSync(pasta, { recursive: true, force: true });
  });

  describe('com a pasta da web', () => {
    it('a raiz devolve o index.html', async () => {
      const { http } = await subir(webCompleta());
      const res = await http.get('/').expect(200);
      expect(res.text).toContain('<div id="root">');
    });

    it('rota de tela devolve o index.html', async () => {
      const { http } = await subir(webCompleta());
      const res = await http.get('/fim-de-semana').expect(200);
      expect(res.text).toContain('<div id="root">');
      expect(res.headers['content-type']).toContain('text/html');
    });

    it('arquivo da web', async () => {
      const { http } = await subir(webCompleta());
      const res = await http.get('/assets/app.js').expect(200);
      expect(res.text).toBe(SCRIPT);
      expect(res.headers['content-type']).toMatch(/javascript/);
    });

    it('pasta relativa à pasta de onde o serviço roda (WEB_DIST=../web/dist): as telas abrem como com a absoluta', async () => {
      const relativa = relative(process.cwd(), webCompleta());
      expect(relativa).not.toBe(resolve(relativa));
      const linhas: string[] = [];
      const { http } = await subir(relativa, linhas);

      const tela = await http.get('/fim-de-semana').expect(200);
      expect(tela.text).toContain('<div id="root">');
      await http.get('/').expect(200);
      await http.get('/assets/app.js').expect(200);
      await http.get('/api/nada').expect(404);
      expect(linhas).toEqual([]);
    });

    it('a API continua no prefixo /api', async () => {
      const { http } = await subir(webCompleta());
      const res = await http.get('/api/saude').expect(200);
      expect(res.body).toMatchObject({ ok: true });
    });

    it('rota da API que não existe continua 404 em JSON', async () => {
      const { http } = await subir(webCompleta());
      const res = await http.get('/api/nada').expect(404);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body).toMatchObject({ statusCode: 404 });
      expect(Array.isArray(res.body.message)).toBe(true);
    });

    it('rota da API que não existe, em mais de um nível, também é 404 em JSON', async () => {
      const { http } = await subir(webCompleta());
      const res = await http.get('/api/registro/2026-12-10/nada').expect(404);
      expect(res.body).toMatchObject({ statusCode: 404 });
      expect(Array.isArray(res.body.message)).toBe(true);
    });

    it('não avisa nada no log', async () => {
      const linhas: string[] = [];
      await subir(webCompleta(), linhas);
      expect(linhas).toEqual([]);
    });

    it('a tela aberta por um link de outro site (Sec-Fetch-Site cross-site) abre; só a API recusa o pedido', async () => {
      const { http } = await subir(webCompleta());
      for (const site of ['cross-site', 'same-site']) {
        const tela = await http.get('/fim-de-semana').set('Sec-Fetch-Site', site).expect(200);
        expect(tela.text).toBe(INDEX);
        const script = await http.get('/assets/app.js').set('Sec-Fetch-Site', site).expect(200);
        expect(script.text).toBe(SCRIPT);
        const api = await http.get('/api/saude').set('Sec-Fetch-Site', site).expect(403);
        expect(api.body).toEqual({ statusCode: 403, message: ['pedido de outro site recusado'] });
      }
    });
  });

  describe('com a pasta da web dentro de uma pasta de nome com ponto (.worktrees, um perfil .playout...)', () => {
    const SEGREDO = 'SEGREDO=nao-sai-daqui';

    /** O `dist` de uma web mínima em `<pasta com ponto no nome>/web`, com um arquivo escondido ao lado do `index.html`. */
    function webEmPastaOculta(): string {
      const oculta = mkdtempSync(join(tmpdir(), '.web-oculta-'));
      pastas.push(oculta);
      const pasta = join(oculta, 'web');
      mkdirSync(join(pasta, 'assets'), { recursive: true });
      writeFileSync(join(pasta, 'index.html'), INDEX);
      writeFileSync(join(pasta, 'assets', 'app.js'), SCRIPT);
      writeFileSync(join(pasta, '.env'), SEGREDO);
      return pasta;
    }

    it('rota de tela devolve o index.html, como numa pasta sem ponto', async () => {
      const { http } = await subir(webEmPastaOculta());
      const res = await http.get('/fim-de-semana').expect(200);
      expect(res.text).toBe(INDEX);
      expect(res.headers['content-type']).toContain('text/html');
    });

    it('a raiz, os arquivos da web e a rota de tela com a pasta relativa também abrem', async () => {
      const relativa = relative(process.cwd(), webEmPastaOculta());
      const { http } = await subir(relativa);
      expect((await http.get('/').expect(200)).text).toBe(INDEX);
      expect((await http.get('/assets/app.js').expect(200)).text).toBe(SCRIPT);
      expect((await http.get('/modelo').expect(200)).text).toBe(INDEX);
    });

    it('a API continua no prefixo /api, e a que não existe é 404 em JSON', async () => {
      const { http } = await subir(webEmPastaOculta());
      await http.get('/api/saude').expect(200);
      const res = await http.get('/api/nada').expect(404);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body).toMatchObject({ statusCode: 404 });
      expect(Array.isArray(res.body.message)).toBe(true);
    });

    it('um arquivo escondido dentro da própria pasta da web não é servido', async () => {
      const { http } = await subir(webEmPastaOculta());
      const res = await http.get('/.env');
      expect(res.text).not.toContain(SEGREDO);
      expect(res.text).toBe(INDEX);
    });
  });

  describe('a API passa na frente da pasta da web', () => {
    /** O `dist` mínimo, com uma pasta `api` dentro dele, como a de um `dist` que tenha uma pasta com esse nome. */
    function webComPastaApi(): string {
      const pasta = webCompleta();
      mkdirSync(join(pasta, 'api'));
      writeFileSync(join(pasta, 'api', 'saude'), 'NAO-E-A-SAUDE');
      writeFileSync(join(pasta, 'api', 'index.html'), 'NAO-E-A-API');
      return pasta;
    }

    it('um arquivo da web em api/saude não toma o lugar de GET /api/saude', async () => {
      const { http } = await subir(webComPastaApi());
      const res = await http.get('/api/saude').expect(200);
      expect(res.body).toMatchObject({ ok: true });
    });

    it('uma pasta api na web não vira redirecionamento de GET /api (301): é o 404 em JSON da API', async () => {
      const { http } = await subir(webComPastaApi());
      const res = await http.get('/api').expect(404);
      expect(res.headers.location).toBeUndefined();
      expect(res.body).toMatchObject({ statusCode: 404 });
      await http.get('/api/').expect(404);
    });

    it('a API com letras maiúsculas (o Express não diferencia) também é da API, não uma tela', async () => {
      const { http } = await subir(webComPastaApi());
      const saude = await http.get('/API/saude').expect(200);
      expect(saude.body).toMatchObject({ ok: true });
      const nada = await http.get('/API/nada').expect(404);
      expect(nada.headers['content-type']).toContain('application/json');
      expect(nada.body).toMatchObject({ statusCode: 404 });
    });

    describe('sem ler o disco da web', () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('node:fs') as typeof import('node:fs');
      const lidos: string[] = [];

      beforeEach(() => {
        lidos.length = 0;
        for (const nome of ['stat', 'lstat', 'statSync', 'lstatSync', 'readdir', 'readdirSync', 'open', 'openSync'] as const) {
          const original = fs[nome] as (...args: unknown[]) => unknown;
          jest.spyOn(fs, nome as 'stat').mockImplementation(((...args: unknown[]) => {
            if (typeof args[0] === 'string') lidos.push(args[0]);
            return original.apply(fs, args);
          }) as never);
        }
      });
      afterEach(() => jest.restoreAllMocks());

      it('GET /api/no-ar (e qualquer GET em /api) não olha nada dentro da pasta da web', async () => {
        const pasta = webComPastaApi();
        const { http } = await subir(pasta);
        lidos.length = 0;

        for (const rota of ['/api/no-ar', '/api/saude', '/API/saude', '/api/nada', '/api']) await http.get(rota);
        expect(lidos.filter((caminho) => caminho.startsWith(pasta))).toEqual([]);
      });

      it('o espião enxerga o disco: um GET de tela olha dentro da pasta da web', async () => {
        const pasta = webCompleta();
        const { http } = await subir(pasta);
        lidos.length = 0;

        await http.get('/assets/app.js').expect(200);
        expect(lidos.filter((caminho) => caminho.startsWith(pasta)).length).toBeGreaterThan(0);
      });
    });
  });

  describe('o index.html que some depois da partida', () => {
    it('a tela dá o 404 em JSON do serviço, não um corpo vazio, e a API segue funcionando', async () => {
      const pasta = webCompleta();
      const { http } = await subir(pasta);
      await http.get('/fim-de-semana').expect(200);

      rmSync(join(pasta, 'index.html'));
      const res = await http.get('/fim-de-semana').expect(404);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body).toMatchObject({ statusCode: 404 });
      expect(Array.isArray(res.body.message)).toBe(true);
      await http.get('/api/saude').expect(200);
    });
  });

  describe('sem a web', () => {
    it.each([
      ['ausente', undefined],
      ['null', null],
      ['vazia', ''],
      ['em branco', '  '],
    ])('web %s: a API funciona, a tela não é servida e o log fica quieto', async (_nome, web) => {
      const linhas: string[] = [];
      const { http } = await subir(web, linhas);
      await http.get('/api/saude').expect(200);
      const res = await http.get('/fim-de-semana').expect(404);
      expect(res.body).toMatchObject({ statusCode: 404 });
      expect(linhas).toEqual([]);
    });

    it('pasta sem index.html: a API funciona e o log avisa uma vez', async () => {
      const pasta = pastaTemporaria();
      writeFileSync(join(pasta, 'sobra.txt'), 'fora do lugar');
      const linhas: string[] = [];
      const { http } = await subir(pasta, linhas);

      await http.get('/api/saude').expect(200);
      await http.get('/fim-de-semana').expect(404);
      await http.get('/sobra.txt').expect(404);
      expect(linhas.filter((l) => l.includes('não tem index.html'))).toEqual([
        `A pasta da web (${pasta}) não tem index.html: as telas não abrem; a API funciona`,
      ]);
    });

    it('pasta relativa sem index.html: o aviso traz o caminho inteiro', async () => {
      const relativa = relative(process.cwd(), pastaTemporaria());
      const linhas: string[] = [];
      const { http } = await subir(relativa, linhas);

      await http.get('/api/saude').expect(200);
      expect(linhas).toEqual([
        `A pasta da web (${resolve(relativa)}) não tem index.html: as telas não abrem; a API funciona`,
      ]);
    });

    it('pasta que não existe: o mesmo aviso, e a API funciona', async () => {
      const pasta = join(pastaTemporaria(), 'nao-existe');
      const linhas: string[] = [];
      const { http } = await subir(pasta, linhas);

      await http.get('/api/saude').expect(200);
      expect(linhas).toEqual([`A pasta da web (${pasta}) não tem index.html: as telas não abrem; a API funciona`]);
    });

    it('pasta cujo index.html é uma pasta: o mesmo aviso', async () => {
      const pasta = pastaTemporaria();
      mkdirSync(join(pasta, 'index.html'));
      const linhas: string[] = [];
      await subir(pasta, linhas);
      expect(linhas).toEqual([`A pasta da web (${pasta}) não tem index.html: as telas não abrem; a API funciona`]);
    });
  });
});
