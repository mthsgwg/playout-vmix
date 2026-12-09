import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { registradorMudo } from '../../adaptadores/registrador';
import { Instante } from '../../motor';
import { ConfigPlayout, lerConfig } from '../../runtime/config';
import { criarApp } from '../app';
import { DependenciasServico } from '../dependencias';

export interface OpcoesAppDeTeste {
  /** ISO com fuso, o "agora" do relógio. Padrão: uma quinta, 12:00 de Brasília. */
  agora?: string;
  /** Sobrescreve blocos da configuração padrão (os três inputs fixos, o resto no padrão). */
  config?: Partial<ConfigPlayout>;
  dependencias?: Partial<DependenciasServico>;
  /** Padrão `':memory:'`; um arquivo, para os testes que reiniciam o serviço. */
  banco?: string;
  /** A pasta do `dist` da web; padrão: nenhuma (só a API). */
  web?: string | null;
}

export interface AppDeTeste {
  app: INestApplication;
  /** `supertest(app.getHttpServer())`. */
  http: ReturnType<typeof request>;
  /** O relógio do serviço: `avancar` move o `agora` que as dependências leem. */
  relogio: { agora: Instante; avancar(ms: number): void };
  fechar(): Promise<void>;
}

const CONFIG_BASE = { vmix: { inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } } };

/** O `vmixEstado` de quem não passou um: falha como um vMix fora, e nenhum teste chega ao vMix de verdade. */
const semVmix = async (): Promise<never> => {
  throw new Error('vMix falso: este teste não definiu vmixEstado');
};

/** O `gcs` de quem não passou um: o NTV-GC está fora, e nenhum teste chega ao NTV-GC de verdade. */
const semGcs: DependenciasServico['gcs'] = {
  listar: async () => {
    throw new Error('NTV-GC falso: este teste não definiu gcs');
  },
};

/**
 * O serviço inteiro em memória: SQLite `:memory:`, relógio controlado, log mudo, sem laços (runtime e agenda) e sem
 * vMix nem NTV-GC (o `vmixEstado` e o `gcs` padrão falham). Sem Telegram na configuração, `telegram` é `null`.
 */
export async function criarAppDeTeste(opcoes: OpcoesAppDeTeste = {}): Promise<AppDeTeste> {
  const relogio = {
    agora: Date.parse(opcoes.agora ?? '2026-12-10T12:00:00-03:00'),
    avancar(ms: number): void {
      relogio.agora += ms;
    },
  };
  const app = await criarApp({
    config: { ...lerConfig(CONFIG_BASE), ...opcoes.config },
    banco: opcoes.banco ?? ':memory:',
    lacos: false,
    web: opcoes.web,
    dependencias: {
      relogio: () => relogio.agora,
      log: registradorMudo,
      vmixEstado: semVmix,
      gcs: semGcs,
      ...opcoes.dependencias,
    },
  });
  return { app, http: request(app.getHttpServer()), relogio, fechar: () => app.close() };
}
