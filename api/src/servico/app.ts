import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DynamicModule, INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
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
import { corpoNaoEJson, exigirJson, FiltroDeErros } from './erros';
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
   * Liga os laços: o runtime, a fila do Telegram e a agenda; padrão `true`. Com `false` (os testes), o serviço só os
   * monta: nenhuma chamada ao vMix, ao NTV-GC nem ao Telegram, e nenhum temporizador.
   */
  lacos?: boolean;
  /**
   * A pasta do `dist` da web, servida na raiz (as telas); relativa, vale a partir da pasta de onde o serviço roda.
   * Ausente, `null` ou em branco: só a API. Sem `index.html` na pasta, o serviço não serve nada e o log avisa.
   */
  web?: string | null;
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

/** O que o fallback das telas lê do pedido do Express (só o que ele usa, como em `erros.ts`). */
interface PedidoDeTela {
  method?: string;
  /** O caminho sem a query. */
  path: string;
}

/** O que ele usa da resposta do Express. */
interface RespostaDeTela {
  headersSent: boolean;
  sendFile(arquivo: string, opcoes: { root: string }, fim: (erro?: Error) => void): void;
}

/** Os caminhos da API: nunca são tela. */
const ehDaApi = (caminho: string): boolean => caminho === '/api' || caminho.startsWith('/api/');

/**
 * O fallback das telas: todo GET fora de `/api` que não é um arquivo da web devolve o `index.html` (a tela cuida do
 * resto: uma rota que não existe volta ao No ar). O `/api/...` que não existe segue para o 404 em JSON do serviço.
 *
 * O `index.html` vai por `{ root: pasta }` e não pelo caminho inteiro: sem `root`, o `send` do Express recusa (404)
 * qualquer caminho com uma pasta de nome começando por ponto (`.worktrees`, um perfil de usuário `.playout`...), e a
 * tela não abriria ao recarregar a página. Com `root`, só os pedaços do pedido contam, e o arquivo é sempre o
 * `index.html`: nenhum arquivo escondido da pasta da web sai por aqui.
 */
function telaDaWeb(pasta: string) {
  return (req: PedidoDeTela, res: RespostaDeTela, proximo: (erro?: unknown) => void): void => {
    const metodo = (req.method ?? '').toUpperCase();
    if ((metodo !== 'GET' && metodo !== 'HEAD') || ehDaApi(req.path)) return proximo();
    res.sendFile('index.html', { root: pasta }, (erro) => {
      // Cabeçalho já enviado (o navegador desistiu no meio): não há mais o que responder.
      if (erro && !res.headersSent) proximo(erro);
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

/** Token, chatId e URL do sinal de vida: o que nenhum log do serviço pode repetir. */
function segredosDe(config: ConfigPlayout): string[] {
  return [config.telegram?.token, config.telegram?.chatId, config.sinalDeVida?.url].filter((s): s is string => !!s);
}

/**
 * Monta o serviço e o deixa iniciado (`init`), sem ouvir porta: quem chama faz o `listen` (`main.ts`) ou usa
 * `getHttpServer()` (os testes). Prefixo `/api`; todo erro sai como `{ statusCode, message: string[] }`; todo pedido
 * fora GET, HEAD e OPTIONS vem com `Content-Type: application/json` (senão, 415). Com `web`, serve também as telas
 * (a SPA, que responde o `index.html` em toda rota fora de `/api`).
 */
export async function criarApp(opcoes: OpcoesApp): Promise<INestApplication> {
  const log = opcoes.dependencias?.log ?? registradorConsole;
  const dependencias: DependenciasServico = { ...criarDependencias(opcoes.config, log), ...opcoes.dependencias };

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
  app.use(exigirJson);
  app.useBodyParser('json');
  app.use(corpoNaoEJson);
  if (web !== null) {
    // A web na raiz: os arquivos dela (o `index.html` na raiz, os de `assets`...) e, no que não é arquivo, as telas.
    app.useStaticAssets(web);
    app.use(telaDaWeb(web));
  }
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new FiltroDeErros(dependencias.log, segredosDe(opcoes.config)));
  await app.init();
  return app;
}
