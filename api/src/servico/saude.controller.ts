import { Controller, Get, Inject } from '@nestjs/common';
import { ConfigPlayout } from '../runtime/config';
import { VERSAO } from '../versao';
import { CONFIG, DEPENDENCIAS, DependenciasServico } from './dependencias';

/** A configuração como a tela a vê. Cada campo é escolhido aqui: o que a configuração ganhar depois não sai sozinho. */
export interface ConfiguracaoPublica {
  vmix: {
    url: string;
    inputs: ConfigPlayout['vmix']['inputs'];
    pastaSnapshots: string;
    pastaGravacoes: string | null;
    /** O bloco da configuração: `null` = o playout não reabre o vMix. Não tem segredo. */
    reabrir: ConfigPlayout['vmix']['reabrir'];
  };
  ntvGc: { url: string };
  /** A central de avisos: se está ligada e o ambiente. A URL e a chave (do ambiente do serviço) nunca saem. */
  avisos: { ligada: boolean; ambiente: string };
  tempos: ConfigPlayout['tempos'];
  servico: { porta: number; banco: string };
  midia: { ffprobe: string; ffmpeg: string; pastas: string[] };
  conferencia: ConfigPlayout['conferencia'];
  /**
   * Fixos, nunca lidos da configuração: só para as telas abertas antes da atualização, cuja versão lia
   * `telegram.configurado` e `sinalDeVida.configurado` e ficava em branco sem eles. As telas novas não os leem (fora
   * dos tipos da web). Saem numa versão seguinte.
   */
  telegram: { configurado: false };
  sinalDeVida: { configurado: false };
}

/**
 * A URL sem o `usuário:senha@` de quem a escreveu assim: a tela mostra o endereço, nunca a credencial. Vai até o último
 * `@` antes da primeira `/`, `?` ou `#`, porque a senha pode ter um `@` dentro.
 */
function semCredenciais(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
}

/**
 * A configuração como a tela a vê: monta campo a campo (nunca `...resto`), URLs sem usuário e senha, e da central de
 * avisos só se está ligada e o ambiente; nenhum segredo sai.
 */
export function configuracaoPublica(
  config: ConfigPlayout,
  central: { ligada: boolean; ambiente: string },
): ConfiguracaoPublica {
  const { vmix, ntvGc, tempos, servico, midia, conferencia } = config;
  return {
    vmix: {
      url: semCredenciais(vmix.url),
      inputs: { ...vmix.inputs },
      pastaSnapshots: vmix.pastaSnapshots,
      pastaGravacoes: vmix.pastaGravacoes,
      reabrir:
        vmix.reabrir === null
          ? null
          : { tarefa: vmix.reabrir.tarefa, programa: vmix.reabrir.programa, preset: vmix.reabrir.preset },
    },
    ntvGc: { url: semCredenciais(ntvGc.url) },
    avisos: { ligada: central.ligada, ambiente: central.ambiente },
    tempos: { ...tempos },
    servico: { porta: servico.porta, banco: servico.banco },
    midia: { ffprobe: midia.ffprobe, ffmpeg: midia.ffmpeg, pastas: [...midia.pastas] },
    conferencia: { semanal: { ...conferencia.semanal }, espacoMinimoGb: conferencia.espacoMinimoGb },
    telegram: { configurado: false },
    sinalDeVida: { configurado: false },
  };
}

/** As duas rotas sem estado do serviço: se está de pé e com que configuração. */
@Controller()
export class SaudeController {
  constructor(
    @Inject(CONFIG) private readonly config: ConfigPlayout,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
  ) {}

  @Get('saude')
  saude(): { ok: true; versao: string } {
    return { ok: true, versao: VERSAO };
  }

  @Get('configuracao')
  configuracao(): ConfiguracaoPublica {
    return configuracaoPublica(this.config, this.dependencias.central);
  }
}
