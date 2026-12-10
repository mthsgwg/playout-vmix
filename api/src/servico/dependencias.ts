import { GcPadrao } from '../adaptadores/ntv-gc';
import { Registrador } from '../adaptadores/registrador';
import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { ArquivosDoDisco, NavegadorDePastas, SistemaDeArquivos } from '../midia/arquivos';
import { LeitorDeMidia, LeitorFfprobe } from '../midia/leitor-de-midia';
import { Instante, PortaAvisos } from '../motor';
import { ConfigPlayout } from '../runtime/config';
import { GanchosRuntime, montarAdaptadores, montarRuntime } from '../runtime/montagem';
import { FonteDeGrades, Runtime } from '../runtime/runtime';

/** Onde o Nest guarda as `DependenciasServico` (`@Inject(DEPENDENCIAS)`). */
export const DEPENDENCIAS = Symbol('DEPENDENCIAS');

/** A configuração lida (`@Inject(CONFIG)`), com os segredos: só o serviço a vê; as respostas usam a versão sem eles. */
export const CONFIG = Symbol('CONFIG');

/** Se o serviço liga os laços (runtime, fila do Telegram, agenda): `OpcoesApp.lacos` (`@Inject(LACOS)`). */
export const LACOS = Symbol('LACOS');

/**
 * Tudo que o serviço usa e que fala com o mundo de fora (relógio, log, leitura de mídia e disco, os adaptadores). Os
 * testes trocam as peças por falsas em `criarApp({ dependencias })`.
 */
export interface DependenciasServico {
  relogio: () => Instante;
  log: Registrador;
  /** A duração dos vídeos (ffprobe). */
  midia: LeitorDeMidia;
  /** O disco: pastas de programas e espaço livre. */
  arquivos: SistemaDeArquivos;
  /** O disco, para navegar pelas pastas liberadas (a rota de arquivos). */
  pastas: NavegadorDePastas;
  /** Por onde os avisos saem: a mesma fila do runtime e da conferência. */
  avisos: PortaAvisos;
  /**
   * O estado do vMix (`GET /api/`), só leitura: fora de uma grade em andamento, é o único acesso do serviço ao vMix
   * (armar uma grade com live, listar os inputs para a tela, a conferência).
   */
  vmixEstado: () => Promise<EstadoVmix>;
  /**
   * Os GCs padrão do NTV-GC, só leitura: a conferência confere os que a grade usa e a tela escolhe o GC do item. Fora de
   * uma grade em andamento, é o único acesso do serviço ao NTV-GC.
   */
  gcs: { listar(): Promise<GcPadrao[]> };
  /** O Telegram, só para perguntar se o bot responde (`getMe`); `null` sem Telegram na configuração. */
  telegram: { conferir(): Promise<void> } | null;
  /** O runtime ligado aos adaptadores, ainda parado. */
  criarRuntime(fonte: FonteDeGrades, ganchos: GanchosRuntime): Runtime;
  /** Liga a fila do Telegram (sem Telegram, não faz nada). */
  ligar(): void;
  /** Desliga a fila do Telegram. Pode ser chamado mais de uma vez. */
  desligar(): void;
  // As tarefas seguintes acrescentam campos aqui.
}

/**
 * As dependências reais. Os adaptadores são montados uma vez só, e só construídos: nenhuma chamada sai daqui nem do
 * runtime enquanto ninguém chama `ligar` e `Runtime.iniciar`.
 */
export function criarDependencias(config: ConfigPlayout, log: Registrador): DependenciasServico {
  const adaptadores = montarAdaptadores(config, { log });
  const disco = new ArquivosDoDisco({ log });
  return {
    relogio: () => Date.now(),
    log,
    midia: new LeitorFfprobe({ ffprobe: config.midia.ffprobe, timeoutMs: 15_000 }),
    arquivos: disco,
    pastas: disco,
    avisos: adaptadores.avisos,
    vmixEstado: () => adaptadores.cliente.estado(),
    gcs: adaptadores.gc,
    telegram: adaptadores.telegram,
    criarRuntime: (fonte, ganchos) => montarRuntime(config, adaptadores, fonte, ganchos, log),
    ligar: () => adaptadores.telegram?.iniciar(),
    desligar: () => adaptadores.telegram?.parar(),
  };
}
