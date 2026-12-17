import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DynamicModule, INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OpcoesDaCentral } from '../adaptadores/central-de-avisos';
import { escreverNoLog, registradorConsole, Registrador } from '../adaptadores/registrador';
import { AgendaService } from '../conferencia/agenda.service';
import { ConferenciaController } from '../conferencia/conferencia.controller';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { ArmadaService } from '../grades/armada.service';
import { GradesController } from '../grades/grades.controller';
import { GradesService } from '../grades/grades.service';
import { ModelosController } from '../grades/modelos.controller';
import { ModelosService } from '../grades/modelos.service';
import { PlanoService } from '../grades/plano.service';
import { ArquivosController } from '../midia/arquivos.controller';
import { CacheDeDuracoes } from '../midia/duracoes';
import { NoArController } from '../no-ar/no-ar.controller';
import { PlayoutService } from '../no-ar/playout.service';
import { RegistroController } from '../registro/registro.controller';
import { RegistroService } from '../registro/registro.service';
import { ConfigPlayout } from '../runtime/config';
import { ENTIDADES } from './banco';
import { CONFIG, criarDependencias, DEPENDENCIAS, DependenciasServico, LACOS } from './dependencias';
import { corpoNaoEJson, exigirJson, FalhaDoServico, FiltroDeErros } from './erros';
import { EventosService } from './eventos.service';
import { SaudeController } from './saude.controller';
import { VmixController } from './vmix.controller';

export interface OpcoesApp {
  config: ConfigPlayout;
  /** O arquivo SQLite (`':memory:'` nos testes). */
  banco: string;
  /** Troca as dependências reais, uma a uma (os testes). */
  dependencias?: Partial<DependenciasServico>;
  /**
   * Liga os laços: o runtime (e com ele o sinal de vida da central de avisos) e a agenda; padrão `true`. Com `false`
   * (os testes), o serviço só os monta: nenhuma chamada ao vMix nem ao NTV-GC, nenhum sinal de vida e nenhum
   * temporizador.
   */
  lacos?: boolean;
  /**
   * A pasta do `dist` da web, servida na raiz (as telas); relativa, vale a partir da pasta de onde o serviço roda.
   * Ausente, `null` ou em branco: só a API. Sem `index.html` na pasta, o serviço não serve nada e o log avisa.
   */
  web?: string | null;
  /**
   * A central de avisos (`AVISOS_URL`, `AVISOS_CHAVE`, `AVISOS_AMBIENTE`, que só o `main.ts` lê do ambiente). Ausente,
   * ou sem URL ou chave: desligada, e os avisos ficam só no log.
   */
  avisos?: OpcoesDaCentral;
  /** Os outros segredos do ambiente que nenhum log pode repetir: o `HTTPS_PROXY`, que pode ter usuário e senha. */
  segredos?: readonly string[];
}

// Onde as tarefas seguintes registram o que criam: a entidade em `ENTIDADES` (banco.ts), o resto nestas duas listas.
const CONTROLADORES = [
  SaudeController,
  ModelosController,
  GradesController,
  NoArController,
  VmixController,
  RegistroController,
  ConferenciaController,
  ArquivosController,
];
const SERVICOS = [
  EventosService,
  ModelosService,
  GradesService,
  PlanoService,
  PlayoutService,
  ArmadaService,
  RegistroService,
  ConferenciaService,
  AgendaService,
];

/** Se `pasta` tem um `index.html` (arquivo): sem ele, o que a web serviria é um 404 em toda tela. */
function temIndexHtml(pasta: string): boolean {
  try {
    return statSync(join(pasta, 'index.html')).isFile();
  } catch {
    return false;
  }
}

/**
 * A pasta da web que o serviço serve (caminho absoluto), ou `null`: sem `web` (ausente, `null` ou em branco), ou numa
 * pasta sem `index.html` (aí o log avisa, uma vez, porque as telas não abrem mas a API funciona). O caminho é
 * resolvido a partir da pasta de onde o serviço roda (`WEB_DIST=../web/dist`), e é esse caminho inteiro que o aviso do
 * log mostra.
 */
function pastaDaWebServida(web: string | null | undefined, log: Registrador): string | null {
  if (web === undefined || web === null || web.trim() === '') return null;
  const pasta = resolve(web);
  if (temIndexHtml(pasta)) return pasta;
  escreverNoLog(log, 'erro', `A pasta da web (${pasta}) não tem index.html: as telas não abrem; a API funciona`);
  return null;
}

/** O que a web lê do pedido do Express (só o que usa, como em `erros.ts`). */
interface PedidoDeTela {
  method?: string;
  /** O caminho sem a query. */
  path: string;
}

/** O que ela usa da resposta do Express. */
interface RespostaDeTela {
  headersSent: boolean;
  sendFile(arquivo: string, opcoes: { root: string }, fim: (erro?: Error) => void): void;
}

type Proximo = (erro?: unknown) => void;

// O `express` já vem com o Nest, mas sem tipos instalados (`@types/express`): só a `static` é usada, aqui descrita.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { static: arquivosDaPasta } = require('express') as {
  static(pasta: string): (req: PedidoDeTela, res: RespostaDeTela, proximo: Proximo) => void;
};

/** Os caminhos da API, que nunca são web. O Express não diferencia maiúsculas nas rotas (`/API/saude` é a API). */
function ehDaApi(caminho: string): boolean {
  const minusculo = caminho.toLowerCase();
  return minusculo === '/api' || minusculo.startsWith('/api/');
}

/** O `Sec-Fetch-Site` de um pedido da própria tela (`same-origin`) ou de um endereço digitado na barra (`none`). */
const DO_PROPRIO_SITE = new Set(['same-origin', 'none']);

/**
 * Middleware do Express, o primeiro de todos (`criarApp`): o pedido à API que o navegador diz vir de outra página
 * (`Sec-Fetch-Site` presente e que não é `same-origin` nem `none`: `cross-site`, `same-site`) é recusado com 403, em
 * qualquer método, antes do 415, do parser de JSON e das rotas, e sem tocar o disco. Sem isso, um GET simples (um
 * `<img src=".../api/arquivos/origem?...">` numa página qualquer aberta na máquina do vMix ou na rede interna) faria o
 * serviço ler o disco e rodar o ffprobe. O pedido sem o cabeçalho (curl, o ensaio, os testes) passa; as telas (fora de
 * `/api`) também, para abrirem por um link.
 */
function recusarOutroSite(
  req: PedidoDeTela & { headers: Record<string, string | string[] | undefined> },
  _res: unknown,
  proximo: Proximo,
): void {
  const site = req.headers['sec-fetch-site'];
  if (site === undefined || !ehDaApi(req.path)) return proximo();
  if (typeof site === 'string' && DO_PROPRIO_SITE.has(site.trim().toLowerCase())) return proximo();
  proximo(new FalhaDoServico(403, ['pedido de outro site recusado']));
}

/** As rotas que leem o disco e rodam o ffprobe (`/api/arquivos` e o que vem abaixo), com o mesmo critério de `ehDaApi`. */
function ehDeArquivos(caminho: string): boolean {
  const minusculo = caminho.toLowerCase();
  return minusculo === '/api/arquivos' || minusculo.startsWith('/api/arquivos/');
}

/** O cabeçalho que as telas mandam em todo pedido (`web/src/api/cliente.ts`), e o valor dele. */
const CABECALHO_DAS_TELAS = 'x-playout';
const VALOR_DAS_TELAS = '1';

/**
 * Middleware do Express, logo depois de `recusarOutroSite`: as rotas de arquivos (`/api/arquivos`...) só respondem a quem
 * manda `X-Playout: 1`, em qualquer método; sem ele (ou com outro valor), 403 `pedido de outro site recusado`, antes de
 * o pedido tocar o disco ou o ffprobe. O `Sec-Fetch-Site` sozinho não basta: o navegador não o manda para http fora de
 * `localhost` (uma página aberta noutro computador, chamando `http://<máquina>:3200`). Já um cabeçalho que não é de
 * pedido simples só sai da página de outro endereço se o serviço permitir (CORS), e ele não permite: o navegador
 * não manda o pedido. As telas mandam o cabeçalho em todo pedido; o `curl` manda com `-H "X-Playout: 1"`. As outras
 * rotas não mudam.
 */
function exigirCabecalhoDasTelas(
  req: PedidoDeTela & { headers: Record<string, string | string[] | undefined> },
  _res: unknown,
  proximo: Proximo,
): void {
  if (!ehDeArquivos(req.path)) return proximo();
  const valor = req.headers[CABECALHO_DAS_TELAS];
  if (typeof valor === 'string' && valor.trim() === VALOR_DAS_TELAS) return proximo();
  proximo(new FalhaDoServico(403, ['pedido de outro site recusado']));
}

/**
 * A web na raiz, num middleware só e **antes** das rotas: todo GET (ou HEAD) fora da API devolve o arquivo da pasta, ou,
 * se não é um arquivo, o `index.html` (a tela cuida do resto: um endereço que não é de tela volta ao No ar). Os
 * pedidos da API passam direto, sem tocar o disco: `GET /api/no-ar` lê só a memória, uma pasta ou arquivo da web chamado
 * `api` não toma o lugar de uma rota, e o `/api/...` que não existe segue para o 404 em JSON do serviço.
 *
 * Os arquivos saem pelo `express.static` (arquivo escondido, de nome com ponto, não sai). O `index.html` vai por
 * `{ root: pasta }` e não pelo caminho inteiro: sem `root`, o `send` do Express recusa (404) qualquer caminho com uma
 * pasta de nome começando por ponto (`.worktrees`, um perfil de usuário `.playout`...), e a tela não abriria ao
 * recarregar a página. Com `root`, só os pedaços do pedido contam, e o arquivo é sempre o `index.html`.
 */
function servirAWeb(pasta: string) {
  const arquivos = arquivosDaPasta(pasta);
  return (req: PedidoDeTela, res: RespostaDeTela, proximo: Proximo): void => {
    const metodo = (req.method ?? '').toUpperCase();
    if ((metodo !== 'GET' && metodo !== 'HEAD') || ehDaApi(req.path)) return proximo();
    arquivos(req, res, (erro) => {
      if (erro) return proximo(erro);
      res.sendFile('index.html', { root: pasta }, (falha) => {
        // Cabeçalho já enviado (o navegador desistiu no meio): não há mais o que responder.
        if (falha && !res.headersSent) proximo(falha);
      });
    });
  };
}

@Module({})
export class AppModule {
  static registrar(opcoes: OpcoesApp, dependencias: DependenciasServico): DynamicModule {
    return {
      module: AppModule,
      imports: [
        TypeOrmModule.forRoot({
          type: 'better-sqlite3',
          database: opcoes.banco,
          synchronize: true,
          entities: ENTIDADES,
          // Banco local: se não abre, a partida falha na hora em vez de tentar de novo por 30 s. A espera entre tentativas
          // é longa de propósito: uma segunda tentativa que alguém ligue aqui aparece no teste como 10 s de atraso.
          retryAttempts: 1,
          retryDelay: 10_000,
        }),
        TypeOrmModule.forFeature(ENTIDADES),
      ],
      controllers: CONTROLADORES,
      providers: [
        { provide: DEPENDENCIAS, useValue: dependencias },
        { provide: CONFIG, useValue: opcoes.config },
        { provide: LACOS, useValue: opcoes.lacos ?? true },
        { provide: CacheDeDuracoes, useFactory: (d: DependenciasServico) => new CacheDeDuracoes(d.midia), inject: [DEPENDENCIAS] },
        ...SERVICOS,
      ],
    };
  }
}

/**
 * A chave da central e os segredos do ambiente (o proxy): o que nenhum log do serviço pode repetir. Sem os espaços em
 * volta, como a central usa a chave; vazio não entra (trocaria cada espaço do log por `***`).
 */
function segredosDe(opcoes: OpcoesApp): string[] {
  return [opcoes.avisos?.chave, ...(opcoes.segredos ?? [])]
    .map((segredo) => segredo?.trim() ?? '')
    .filter((segredo) => segredo !== '');
}

/**
 * Monta o serviço e o deixa iniciado (`init`), sem ouvir porta: quem chama faz o `listen` (`main.ts`) ou usa
 * `getHttpServer()` (os testes). Prefixo `/api`; todo erro sai como `{ statusCode, message: string[] }`; o pedido à API
 * que o navegador diz vir de outro site é 403; as rotas de arquivos só respondem com `X-Playout: 1` (senão, 403); todo
 * pedido fora GET, HEAD e OPTIONS vem com `Content-Type: application/json` (senão, 415). Com `web`, serve também as
 * telas (a SPA, que responde o `index.html` em toda rota fora de `/api`).
 */
export async function criarApp(opcoes: OpcoesApp): Promise<INestApplication> {
  const log = opcoes.dependencias?.log ?? registradorConsole;
  const dependencias: DependenciasServico = {
    ...criarDependencias(opcoes.config, log, opcoes.avisos),
    ...opcoes.dependencias,
  };

  // Sem o logger do Nest: o serviço escreve pelo `Registrador`, e na partida que falha quem chamou conta o motivo.
  // `abortOnError: false`: sem ele o Nest dá `process.abort()` em vez de rejeitar a promessa.
  // `bodyParser: false`: o parser de JSON entra à mão, com o `exigirJson` antes dele e o `corpoNaoEJson` logo depois
  // (a API só fala JSON).
  const web = pastaDaWebServida(opcoes.web, dependencias.log);
  const app = await NestFactory.create<NestExpressApplication>(AppModule.registrar(opcoes, dependencias), {
    logger: false,
    abortOnError: false,
    bodyParser: false,
  });
  app.use(recusarOutroSite);
  app.use(exigirCabecalhoDasTelas);
  app.use(exigirJson);
  app.useBodyParser('json');
  app.use(corpoNaoEJson);
  if (web !== null) app.use(servirAWeb(web));
  app.setGlobalPrefix('api');
  app.useGlobalFilters(
    new FiltroDeErros(dependencias.log, segredosDe(opcoes), {
      relatar: (falha) => dependencias.central.relatarFalha(falha),
      relogio: dependencias.relogio,
    }),
  );
  await app.init();
  return app;
}
