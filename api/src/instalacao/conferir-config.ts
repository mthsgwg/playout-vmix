import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { camposObsoletos, ConfigPlayout, lerConfig, textoDoCampoObsoleto } from '../runtime/config';

/**
 * Confere `playout.config.json` e a máquina, e diz o que falta. Quem chama é o `conferir.ps1`:
 *
 *   node api/dist/instalacao/conferir-config.js --config <arquivo>
 *
 * É um relatório: sempre sai com 0 (quem lê as linhas decide). Nunca repete o que está nos campos obsoletos (o
 * token do bot, a URL de um monitor): só diz que não valem mais e, com valor, que devem ser apagados. A central de
 * avisos fica no ambiente do serviço, e quem a confere é o `conferir.ps1`.
 */

/** Cada linha do relatório começa por uma destas marcas, com o texto alinhado na coluna 10. */
const MARCA_OK = 'OK       ';
const MARCA_ATENCAO = 'ATENÇÃO  ';

const USO = `Uso: node api/dist/instalacao/conferir-config.js --config <arquivo>

  --config <arquivo>  a configuração a conferir (playout.config.json)`;

/** Quanto esperar o `-version` do ffprobe e do ffmpeg. */
const TIMEOUT_DO_PROGRAMA_MS = 10_000;

export interface LinhaDaConferencia {
  /** `false` vira uma linha ATENÇÃO. */
  ok: boolean;
  texto: string;
}

/** O que a conferência pergunta à máquina (nos testes, uma mentira). */
export interface AmbienteDaConferencia {
  /** O arquivo ou a pasta existe? */
  existe(caminho: string): boolean;
  /** O programa roda com esses argumentos e sai com 0? */
  roda(programa: string, args: readonly string[]): Promise<boolean>;
}

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/**
 * Por que o texto não é um JSON, sem repetir o texto: ele pode ter um token velho, e o erro do `JSON.parse` traz
 * pedaços dele. Só a linha e a coluna (ou a posição) vão para a mensagem.
 */
function motivoDoJson(erro: unknown): string {
  const mensagem = motivoDe(erro);
  const onde = /line (\d+) column (\d+)/.exec(mensagem);
  const posicao = /position (\d+)/.exec(mensagem);
  const ponto = onde ? ` (linha ${onde[1]}, coluna ${onde[2]})` : posicao ? ` (posição ${posicao[1]})` : '';
  return `não é um JSON válido${ponto}; confira as vírgulas, as aspas e as chaves perto desse ponto`;
}

/**
 * O texto como `lerConfig` o devolve (e o JSON, para os campos obsoletos), ou a mensagem pronta de por que não vale
 * (nunca com um pedaço do texto).
 */
function lerTexto(texto: string): { config: ConfigPlayout; json: unknown } | { motivo: string } {
  let json: unknown;
  try {
    // O Bloco de Notas antigo grava o UTF-8 com uma marca no começo, que o JSON não aceita.
    json = JSON.parse(texto.replace(/^﻿/, '')) as unknown;
  } catch (erro) {
    return { motivo: motivoDoJson(erro) };
  }
  try {
    return { config: lerConfig(json), json };
  } catch (erro) {
    // As mensagens do `lerConfig` só dizem o caminho do campo, nunca o que foi escrito nele.
    return { motivo: motivoDe(erro) };
  }
}

/** `roda` que rejeita vale `false`: um programa que não dá para rodar é um programa que não roda. */
async function rodaOuNao(amb: AmbienteDaConferencia, programa: string): Promise<boolean> {
  try {
    return await amb.roda(programa, ['-version']);
  } catch {
    return false;
  }
}

/**
 * As linhas da conferência, em ordem. Se o texto não vale (JSON ou `lerConfig`), só uma linha ATENÇÃO. Uma pasta de
 * vídeos ou de gravações que existe não gera linha: só o que falta.
 */
export async function conferirConfig(texto: string, amb: AmbienteDaConferencia): Promise<LinhaDaConferencia[]> {
  const lida = lerTexto(texto);
  if ('motivo' in lida) return [{ ok: false, texto: `a configuração não vale: ${lida.motivo}` }];
  const { config, json } = lida;

  const linhas: LinhaDaConferencia[] = [{ ok: true, texto: 'a configuração é válida' }];
  const aviso = (texto: string): void => {
    linhas.push({ ok: false, texto });
  };
  /** Uma linha OK ou ATENÇÃO conforme o resultado. */
  const conferido = (ok: boolean, textoOk: string, textoAviso: string): void => {
    linhas.push({ ok, texto: ok ? textoOk : textoAviso });
  };

  const { reabrir } = config.vmix;
  if (reabrir === null) {
    aviso('sem vmix.reabrir: o playout não reabre o vMix se ele fechar ou travar');
  } else {
    conferido(
      amb.existe(reabrir.programa),
      `programa do vMix: ${reabrir.programa}`,
      `o programa do vMix não existe: ${reabrir.programa}`,
    );
    conferido(
      amb.existe(reabrir.preset),
      `preset do vMix: ${reabrir.preset}`,
      `o preset do vMix não existe: ${reabrir.preset}`,
    );
  }

  const { ffprobe, ffmpeg, pastas } = config.midia;
  conferido(
    await rodaOuNao(amb, ffprobe),
    `ffprobe: ${ffprobe}`,
    `o ffprobe não roda (${ffprobe}): sem ele, armar e conferir falham`,
  );
  conferido(
    await rodaOuNao(amb, ffmpeg),
    `ffmpeg: ${ffmpeg}`,
    `o ffmpeg não roda (${ffmpeg}): sem ele, uma imagem congelada na origem passa por live normal`,
  );

  if (pastas.length === 0) aviso('midia.pastas vazia: o Escolher… das telas não mostra pasta nenhuma');
  for (const pasta of pastas) {
    if (!amb.existe(pasta)) aviso(`a pasta de vídeos não existe: ${pasta}`);
  }

  const { pastaGravacoes } = config.vmix;
  if (pastaGravacoes === null) aviso('vmix.pastaGravacoes vazia: a conferência não olha o espaço em disco');
  else if (!amb.existe(pastaGravacoes)) aviso(`a pasta de gravações não existe: ${pastaGravacoes}`);

  // Os avisos e o sinal de vida vão pela central de avisos: os campos velhos não valem mais (com valor, segredo velho).
  for (const campo of camposObsoletos(json)) aviso(textoDoCampoObsoleto(campo));
  return linhas;
}

/** `--config <arquivo>`, uma vez só. `erro` diz o que há de errado. */
function lerArgumentos(argv: readonly string[]): { config: string } | { erro: string } {
  let config: string | undefined;
  for (let i = 0; i < argv.length; i += 2) {
    const opcao = argv[i];
    if (opcao !== '--config') return { erro: `opção desconhecida: ${opcao}` };
    const valor = argv[i + 1];
    if (valor === undefined || valor.trim() === '' || valor.startsWith('--')) {
      return { erro: 'a opção --config precisa de um arquivo logo depois' };
    }
    if (config !== undefined) return { erro: 'a opção --config foi dada mais de uma vez' };
    config = valor;
  }
  return config === undefined ? { erro: 'falta a opção --config <arquivo>' } : { config };
}

const execucao = (programa: string, args: readonly string[]): Promise<boolean> =>
  new Promise((resolve) => {
    execFile(programa, [...args], { timeout: TIMEOUT_DO_PROGRAMA_MS, windowsHide: true }, (erro) => resolve(erro === null));
  });

/** O ambiente de verdade: o sistema de arquivos e os programas da máquina. */
const AMBIENTE_REAL: AmbienteDaConferencia = { existe: existsSync, roda: execucao };

/** O arquivo lido, ou a linha ATENÇÃO de por que não deu. Só o código do erro (ENOENT, EACCES): a mensagem do sistema repetiria o caminho. */
function lerArquivo(ler: (caminho: string) => string, caminho: string): { texto: string } | { linha: LinhaDaConferencia } {
  try {
    return { texto: ler(caminho) };
  } catch (erro) {
    const codigo = (erro as { code?: unknown }).code;
    const porque = typeof codigo === 'string' ? ` (${codigo})` : '';
    return { linha: { ok: false, texto: `a configuração não vale: não consegui ler o arquivo "${caminho}"${porque}` } };
  }
}

export interface DependenciasConferir {
  /** Lê um arquivo de texto. Padrão: o sistema de arquivos, em UTF-8. */
  ler?(caminho: string): string;
  /** Padrão: o sistema de arquivos e os programas da máquina. */
  amb?: AmbienteDaConferencia;
  /** Padrão: o console. */
  saida?(texto: string): void;
}

/** A linha de comando: 0 sempre que houve relatório (é isso que o `conferir.ps1` lê), 2 se os argumentos estão errados. */
export async function main(argv: readonly string[], deps: DependenciasConferir = {}): Promise<number> {
  const ler = deps.ler ?? ((caminho: string): string => readFileSync(caminho, 'utf8'));
  const amb = deps.amb ?? AMBIENTE_REAL;
  const saida = deps.saida ?? ((texto: string): void => console.log(texto));

  const argumentos = lerArgumentos(argv);
  if ('erro' in argumentos) {
    saida(`Erro: ${argumentos.erro}\n\n${USO}`);
    return 2;
  }

  const lido = lerArquivo(ler, argumentos.config);
  const linhas = 'texto' in lido ? await conferirConfig(lido.texto, amb) : [lido.linha];
  for (const { ok, texto } of linhas) saida(`${ok ? MARCA_OK : MARCA_ATENCAO}${texto}`);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (codigo) => {
      process.exitCode = codigo;
    },
    (erro: unknown) => {
      console.error(`Erro inesperado: ${motivoDe(erro)}`);
      process.exitCode = 1;
    },
  );
}
