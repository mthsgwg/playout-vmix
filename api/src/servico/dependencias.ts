import { Registrador } from '../adaptadores/registrador';
import { Instante } from '../motor';
import { ConfigPlayout } from '../runtime/config';

/** Onde o Nest guarda as `DependenciasServico` (`@Inject(DEPENDENCIAS)`). */
export const DEPENDENCIAS = Symbol('DEPENDENCIAS');

/** A configuração lida (`@Inject(CONFIG)`), com os segredos: só o serviço a vê; as respostas usam a versão sem eles. */
export const CONFIG = Symbol('CONFIG');

/**
 * Tudo que o serviço usa e que fala com o mundo de fora (relógio, log, e nas tarefas seguintes os adaptadores e a
 * leitura de mídia). Os testes trocam as peças por falsas em `criarApp({ dependencias })`.
 */
export interface DependenciasServico {
  relogio: () => Instante;
  log: Registrador;
  // As tarefas seguintes acrescentam campos aqui.
}

/** As dependências reais. */
export function criarDependencias(_config: ConfigPlayout, log: Registrador): DependenciasServico {
  return {
    relogio: () => Date.now(),
    log,
  };
}
