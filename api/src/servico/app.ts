import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DynamicModule, INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ServeStaticModule } from '@nestjs/serve-static';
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
 * resolvido a partir da pasta de onde o serviço roda: o `serve-static` entrega o `index.html` das rotas de tela com
 * `sendFile`, que recusa caminho relativo (`WEB_DIST=../web/dist` daria 500 em toda tela, menos na raiz).
 */
function pastaDaWebServida(web: string | null | undefined, log: Registrador): string | null {
  if (web === undefined || web === null || web.trim() === '') return null;
  const pasta = resolve(web);
  if (temIndexHtml(pasta)) return pasta;
  escreverNoLog(log, 'erro', `A pasta da web (${pasta}) não tem index.html: as telas não abrem; a API funciona`);
  return null;
}

@Module({})
export class AppModule {
  /** `opcoes.web` é a pasta da web a servir (já conferida por `criarApp`); `null` ou ausente, só a API. */
  static registrar(opcoes: OpcoesApp, dependencias: DependenciasServico): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // A web na raiz, menos o que é da API: o `/api/...` que não existe segue para o 404 em JSON do serviço.
        ...(opcoes.web ? [ServeStaticModule.forRoot({ rootPath: opcoes.web, exclude: ['/api/{*splat}'] })] : []),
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
  const app = await NestFactory.create<NestExpressApplication>(AppModule.registrar({ ...opcoes, web }, dependencias), {
    logger: false,
    abortOnError: false,
    bodyParser: false,
  });
  app.use(exigirJson);
  app.useBodyParser('json');
  app.use(corpoNaoEJson);
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new FiltroDeErros(dependencias.log, segredosDe(opcoes.config)));
  await app.init();
  return app;
}
