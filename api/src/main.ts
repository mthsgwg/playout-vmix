import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { escreverNoLog, registradorConsole } from './adaptadores/registrador';
import { lerConfig } from './runtime/config';
import { lerJson } from './runtime/ensaio';
import { criarApp } from './servico/app';

const CONFIG_PADRAO = 'playout.config.json';

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/** `--config <arquivo>`; sem ele, `playout.config.json` na pasta de onde o serviço roda. */
function arquivoDeConfig(argv: readonly string[]): string {
  if (argv.length === 0) return CONFIG_PADRAO;
  if (argv.length === 2 && argv[0] === '--config' && !argv[1].startsWith('--')) return argv[1];
  throw new Error('argumentos inválidos. Uso: node dist/main.js [--config <arquivo>]');
}

async function iniciar(): Promise<void> {
  const config = lerConfig(await lerJson(arquivoDeConfig(process.argv.slice(2)), 'configuração'));

  if (config.servico.banco !== ':memory:') mkdirSync(dirname(config.servico.banco), { recursive: true });

  const app = await criarApp({ config, banco: config.servico.banco });
  app.enableShutdownHooks();
  await app.listen(config.servico.porta, '0.0.0.0');
  escreverNoLog(registradorConsole, 'info', `NTV Playout ouvindo na porta ${config.servico.porta}`);
}

iniciar().catch((erro: unknown) => {
  console.error(`Erro: ${motivoDe(erro)}`);
  process.exit(1);
});
