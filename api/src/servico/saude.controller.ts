import { Controller, Get, Inject } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigPlayout } from '../runtime/config';
import { CONFIG } from './dependencias';

// De `src/servico` e de `dist/servico`, o `package.json` fica dois níveis acima.
const VERSAO = (JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { version: string }).version;

/** A configuração como a tela a vê: Telegram e sinal de vida só dizem se estão configurados; nenhum segredo sai. */
export function configuracaoPublica(config: ConfigPlayout) {
  const { telegram, sinalDeVida, ...resto } = config;
  return {
    ...resto,
    telegram: { configurado: telegram !== null },
    sinalDeVida: { configurado: sinalDeVida !== null },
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
  configuracao(): ReturnType<typeof configuracaoPublica> {
    return configuracaoPublica(this.config);
  }
}
