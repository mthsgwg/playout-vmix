import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { OpcoesDaCentral } from './adaptadores/central-de-avisos';
import { escreverNoLog, registradorConsole } from './adaptadores/registrador';
import { camposObsoletos, lerConfig, textoDoCampoObsoleto } from './runtime/config';
import { lerJson } from './runtime/ensaio';
import { criarApp } from './servico/app';

const CONFIG_PADRAO = 'playout.config.json';

/** A pasta do `dist` da web: `WEB_DIST`, ou `web` na pasta de onde o serviço roda. */
const pastaDaWeb = (): string => process.env.WEB_DIST ?? join(process.cwd(), 'web');

/**
 * A central de avisos, do ambiente do serviço (o `deploy\avisos.bat` as grava). Este é o único lugar que lê essas
 * variáveis; sem URL ou chave, a central fica desligada. A chave nunca vai ao log, à tela nem a uma resposta.
 */
const centralDoAmbiente = (): OpcoesDaCentral => ({
  url: process.env.AVISOS_URL,
  chave: process.env.AVISOS_CHAVE,
  ambiente: process.env.AVISOS_AMBIENTE,
});

/**
 * Os segredos do ambiente que o log esconde: o proxy (que o próprio Node segue, com `NODE_USE_ENV_PROXY`) pode ter
 * usuário e senha. Só é lido para isso.
 */
const segredosDoAmbiente = (): string[] =>
  [process.env.HTTPS_PROXY ?? process.env.https_proxy].filter((s): s is string => s !== undefined);

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/** `--config <arquivo>`; sem ele, `playout.config.json` na pasta de onde o serviço roda. */
function arquivoDeConfig(argv: readonly string[]): string {
  if (argv.length === 0) return CONFIG_PADRAO;
  if (argv.length === 2 && argv[0] === '--config' && !argv[1].startsWith('--')) return argv[1];
  throw new Error('argumentos inválidos. Uso: node dist/main.js [--config <arquivo>]');
}

async function iniciar(): Promise<void> {
  const json = await lerJson(arquivoDeConfig(process.argv.slice(2)), 'configuração');
  const config = lerConfig(json);
  // A configuração instalada antes da central ainda tem `telegram` e `sinalDeVida`: aceitos, ignorados, uma linha cada.
  for (const campo of camposObsoletos(json)) {
    escreverNoLog(registradorConsole, 'info', `Configuração: ${textoDoCampoObsoleto(campo)}`);
  }

  if (config.servico.banco !== ':memory:') mkdirSync(dirname(config.servico.banco), { recursive: true });

  const app = await criarApp({
    config,
    banco: config.servico.banco,
    web: pastaDaWeb(),
    avisos: centralDoAmbiente(),
    segredos: segredosDoAmbiente(),
  });
  app.enableShutdownHooks();
  await app.listen(config.servico.porta, '0.0.0.0');
  escreverNoLog(registradorConsole, 'info', `NTV Playout ouvindo na porta ${config.servico.porta}`);
}

iniciar().catch((erro: unknown) => {
  console.error(`Erro: ${motivoDe(erro)}`);
  process.exit(1);
});
