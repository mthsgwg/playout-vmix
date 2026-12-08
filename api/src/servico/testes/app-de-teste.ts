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

/**
 * O serviço inteiro em memória: SQLite `:memory:`, relógio controlado, log mudo, sem laços (runtime e agenda) e sem
 * vMix (o `vmixEstado` padrão falha).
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
    dependencias: { relogio: () => relogio.agora, log: registradorMudo, vmixEstado: semVmix, ...opcoes.dependencias },
  });
  return { app, http: request(app.getHttpServer()), relogio, fechar: () => app.close() };
}
