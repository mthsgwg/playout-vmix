import { hostname } from 'node:os';
import { CentralDeAvisos, OpcoesDaCentral } from '../adaptadores/central-de-avisos';
import { AdaptadorGc } from '../adaptadores/ntv-gc';
import { Registrador } from '../adaptadores/registrador';
import { AdaptadorVmix } from '../adaptadores/vmix/adaptador-vmix';
import { ClienteVmix } from '../adaptadores/vmix/cliente-vmix';
import { DetectorDeSinal } from '../adaptadores/vmix/detector-de-sinal';
import { CinzaFfmpeg } from '../adaptadores/vmix/cinza-ffmpeg';
import { SnapshotsVmix } from '../adaptadores/vmix/snapshots-vmix';
import { WindowsDoVmix } from '../adaptadores/windows/windows-do-vmix';
import { PortaAvisos } from '../motor';
import { VERSAO } from '../versao';
import { ConfigPlayout, nomeDoProcesso } from './config';
import { DependenciasRuntime, FonteDeGrades, Runtime } from './runtime';
import { VigiaDoVmix } from './vigia-do-vmix';

export const TIMEOUT_VMIX_MS = 2000;
/** O ffmpeg lê um snapshot em ~30 ms; o detector tira um por segundo. */
export const TIMEOUT_FFMPEG_MS = 2000;
const TIMEOUT_GC_MS = 1000;

/** Os adaptadores reais, montados uma vez só: o runtime e o serviço usam os mesmos (a mesma central de avisos). */
export interface Adaptadores {
  cliente: ClienteVmix;
  vmix: AdaptadorVmix;
  gc: AdaptadorGc;
  /** A central de avisos: os relatos, as falhas, o sinal de vida e o estado para a tela. Desligada sem URL ou chave. */
  central: CentralDeAvisos;
  /** Por onde os avisos saem: a própria `central` (que escreve todo aviso no log e relata os que saem). */
  avisos: PortaAvisos;
  snapshots: SnapshotsVmix;
}

/** O que o runtime chama para guardar e retomar a grade em andamento (as sementes, os fatos e os avisos). */
export type GanchosRuntime = Pick<DependenciasRuntime, 'sementes' | 'aoAcrescentarFatos' | 'aoAvisar'>;

/**
 * vMix, NTV-GC, a central de avisos e os snapshots do detector de sinal. Só constrói: nenhuma chamada sai daqui (a
 * central só manda o que lhe pedem: um aviso, uma falha, o sinal de vida que o runtime liga). `central` são as opções
 * que o `main.ts` lê do ambiente; sem elas (o ensaio, os testes), a central fica desligada e os avisos, só no log.
 */
export function montarAdaptadores(
  config: ConfigPlayout,
  deps: { log: Registrador; central?: OpcoesDaCentral },
): Adaptadores {
  const { log } = deps;
  const cliente = new ClienteVmix({ url: config.vmix.url, timeoutMs: TIMEOUT_VMIX_MS });
  const central = new CentralDeAvisos({ ...deps.central, maquina: hostname(), versao: VERSAO, log });
  return {
    cliente,
    vmix: new AdaptadorVmix(cliente, config.vmix.inputs, { log }),
    gc: new AdaptadorGc({ url: config.ntvGc.url, timeoutMs: TIMEOUT_GC_MS }),
    central,
    avisos: central,
    snapshots: new SnapshotsVmix(cliente, config.vmix.pastaSnapshots, {
      cinza: new CinzaFfmpeg({ ffmpeg: config.midia.ffmpeg, timeoutMs: TIMEOUT_FFMPEG_MS }),
      log,
    }),
  };
}

/**
 * O vigia que reabre o vMix pela tarefa agendada, ou `null` sem `vmix.reabrir` na configuração (o caso do Mac e do
 * ensaio sem ela). Só constrói: nada é chamado antes de o runtime ter um motor.
 */
function montarVigia(config: ConfigPlayout, a: Adaptadores, log: Registrador): VigiaDoVmix | null {
  const { reabrir } = config.vmix;
  if (reabrir === null) return null;
  return new VigiaDoVmix({
    windows: new WindowsDoVmix({ processo: nomeDoProcesso(reabrir.programa), tarefa: reabrir.tarefa }),
    vmix: { estado: () => a.cliente.estado(), ligarSaidaExterna: () => a.cliente.funcao('StartExternal') },
    log,
  });
}

/**
 * O `Runtime` ligado aos adaptadores, ainda parado (só `iniciar` liga os laços; ele só mexe no vMix a partir de 10 min
 * antes do primeiro item da grade que a `fonte` devolve). Com `vmix.reabrir`, leva o vigia que reabre o vMix.
 */
export function montarRuntime(
  config: ConfigPlayout,
  a: Adaptadores,
  fonte: FonteDeGrades,
  ganchos: GanchosRuntime,
  log: Registrador,
): Runtime {
  return new Runtime({
    fonte,
    portas: { vmix: a.vmix, gc: a.gc, avisos: a.avisos },
    vmix: {
      estado: () => a.cliente.estado(),
      removerOrfaos: () => a.vmix.removerOrfaos(),
      esquecerInputs: () => a.vmix.esquecerInputs(),
      videoDaContingencia: (estado, lido) => a.vmix.videoDaContingencia(estado, lido),
    },
    vigia: montarVigia(config, a, log),
    criarDetector: (inputs, aoMudar) => new DetectorDeSinal(inputs, a.snapshots, aoMudar, { log }),
    central: a.central,
    log,
    tempos: config.tempos,
    // Presos a `ganchos`: um método de classe continua com o `this` dela.
    sementes: ganchos.sementes?.bind(ganchos),
    aoAcrescentarFatos: ganchos.aoAcrescentarFatos?.bind(ganchos),
    aoAvisar: ganchos.aoAvisar?.bind(ganchos),
  });
}
