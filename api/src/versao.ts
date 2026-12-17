import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A versão do `api` (`package.json`): a do `GET /api/saude` e a do `contexto` dos relatos à central de avisos. De `src/`
 * (os testes) e de `dist/` (o serviço), o `package.json` fica um nível acima.
 */
export const VERSAO: string = (JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8')) as { version: string })
  .version;
