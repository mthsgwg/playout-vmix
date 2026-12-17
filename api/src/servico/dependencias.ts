import { CentralDoServico, OpcoesDaCentral } from '../adaptadores/central-de-avisos';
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

/** Se o serviço liga os laços (runtime e agenda): `OpcoesApp.lacos` (`@Inject(LACOS)`). */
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
  /** Por onde os avisos saem: a mesma central de avisos do runtime e da conferência. */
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
  /**
   * A central de avisos: se está ligada e em que ambiente (a tela Configurações), como respondeu por último (a tela No
   * ar e a conferência, sem pedido à rede) e as falhas do serviço. O sinal de vida quem liga e para é o runtime.
   */
  central: CentralDoServico;
  /** O runtime ligado aos adaptadores, ainda parado. */
  criarRuntime(fonte: FonteDeGrades, ganchos: GanchosRuntime): Runtime;
  /** Liga o que o serviço tem fora do runtime e da agenda: hoje, nada (a central não tem laço próprio). */
  ligar(): void;
  /** Encerra a central de avisos (o sinal de vida e o reenvio). Pode ser chamado mais de uma vez. */
  desligar(): void;
  // As tarefas seguintes acrescentam campos aqui.
}

/**
 * As dependências reais. Os adaptadores são montados uma vez só, e só construídos: nenhuma chamada sai daqui nem do
 * runtime enquanto ninguém chama `Runtime.iniciar` (ou manda um aviso). `central` são as opções da central de avisos,
 * que só o `main.ts` lê do ambiente; sem elas, a central fica desligada.
 */
export function criarDependencias(
  config: ConfigPlayout,
  log: Registrador,
  central?: OpcoesDaCentral,
): DependenciasServico {
  const adaptadores = montarAdaptadores(config, { log, central });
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
    central: adaptadores.central,
    criarRuntime: (fonte, ganchos) => montarRuntime(config, adaptadores, fonte, ganchos, log),
    ligar: () => undefined,
    desligar: () => adaptadores.central.encerrar(),
  };
}
