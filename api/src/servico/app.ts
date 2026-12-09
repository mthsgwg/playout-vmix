import { DynamicModule, INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { registradorConsole } from '../adaptadores/registrador';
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
 * fora GET, HEAD e OPTIONS vem com `Content-Type: application/json` (senão, 415).
 */
export async function criarApp(opcoes: OpcoesApp): Promise<INestApplication> {
  const log = opcoes.dependencias?.log ?? registradorConsole;
  const dependencias: DependenciasServico = { ...criarDependencias(opcoes.config, log), ...opcoes.dependencias };

  // Sem o logger do Nest: o serviço escreve pelo `Registrador`, e na partida que falha quem chamou conta o motivo.
  // `abortOnError: false`: sem ele o Nest dá `process.abort()` em vez de rejeitar a promessa.
  // `bodyParser: false`: o parser de JSON entra à mão, com o `exigirJson` antes dele e o `corpoNaoEJson` logo depois
  // (a API só fala JSON).
  const app = await NestFactory.create<NestExpressApplication>(AppModule.registrar(opcoes, dependencias), {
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
