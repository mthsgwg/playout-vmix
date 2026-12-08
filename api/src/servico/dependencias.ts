import { Registrador } from '../adaptadores/registrador';
import { ArquivosDoDisco, SistemaDeArquivos } from '../midia/arquivos';
import { LeitorDeMidia, LeitorFfprobe } from '../midia/leitor-de-midia';
import { Instante } from '../motor';
import { ConfigPlayout } from '../runtime/config';

/** Onde o Nest guarda as `DependenciasServico` (`@Inject(DEPENDENCIAS)`). */
export const DEPENDENCIAS = Symbol('DEPENDENCIAS');

/** A configuração lida (`@Inject(CONFIG)`), com os segredos: só o serviço a vê; as respostas usam a versão sem eles. */
export const CONFIG = Symbol('CONFIG');

/**
 * Tudo que o serviço usa e que fala com o mundo de fora (relógio, log, leitura de mídia e disco, e nas tarefas
 * seguintes os adaptadores). Os testes trocam as peças por falsas em `criarApp({ dependencias })`.
 */
export interface DependenciasServico {
  relogio: () => Instante;
  log: Registrador;
  /** A duração dos vídeos (ffprobe). */
  midia: LeitorDeMidia;
  /** O disco: pastas de programas e espaço livre. */
  arquivos: SistemaDeArquivos;
  // As tarefas seguintes acrescentam campos aqui.
}

/** As dependências reais. */
export function criarDependencias(config: ConfigPlayout, log: Registrador): DependenciasServico {
  return {
    relogio: () => Date.now(),
    log,
    midia: new LeitorFfprobe({ ffprobe: config.midia.ffprobe, timeoutMs: 15_000 }),
    arquivos: new ArquivosDoDisco(),
  };
}
