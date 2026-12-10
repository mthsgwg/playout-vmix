import { Controller, Get, Inject } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigPlayout } from '../runtime/config';
import { CONFIG } from './dependencias';

// De `src/servico` e de `dist/servico`, o `package.json` fica dois níveis acima.
const VERSAO = (JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { version: string }).version;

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
  telegram: { configurado: boolean };
  sinalDeVida: { configurado: boolean };
  tempos: ConfigPlayout['tempos'];
  servico: { porta: number; banco: string };
  midia: { ffprobe: string; ffmpeg: string; pastas: string[] };
  conferencia: ConfigPlayout['conferencia'];
}

/**
 * A URL sem o `usuário:senha@` de quem a escreveu assim: a tela mostra o endereço, nunca a credencial. Vai até o último
 * `@` antes da primeira `/`, `?` ou `#`, porque a senha pode ter um `@` dentro.
 */
function semCredenciais(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
}

/**
 * A configuração como a tela a vê: monta campo a campo (nunca `...resto`), URLs sem usuário e senha, e Telegram e
 * sinal de vida só dizem se estão configurados; nenhum segredo sai.
 */
export function configuracaoPublica(config: ConfigPlayout): ConfiguracaoPublica {
  const { vmix, ntvGc, telegram, sinalDeVida, tempos, servico, midia, conferencia } = config;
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
    telegram: { configurado: telegram !== null },
    sinalDeVida: { configurado: sinalDeVida !== null },
    tempos: { ...tempos },
    servico: { porta: servico.porta, banco: servico.banco },
    midia: { ffprobe: midia.ffprobe, ffmpeg: midia.ffmpeg, pastas: [...midia.pastas] },
    conferencia: { semanal: { ...conferencia.semanal }, espacoMinimoGb: conferencia.espacoMinimoGb },
  };
}

/** As duas rotas sem estado do serviço: se está de pé e com que configuração. */
@Controller()
export class SaudeController {
  constructor(@Inject(CONFIG) private readonly config: ConfigPlayout) {}

  @Get('saude')
  saude(): { ok: true; versao: string } {
    return { ok: true, versao: VERSAO };
  }

  @Get('configuracao')
  configuracao(): ConfiguracaoPublica {
    return configuracaoPublica(this.config);
  }
}
