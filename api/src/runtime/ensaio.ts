import { readFile } from 'node:fs/promises';
import { AdaptadorGc } from '../adaptadores/ntv-gc';
import { escreverNoLog, Registrador, registradorConsole } from '../adaptadores/registrador';
import { SinalDeVida } from '../adaptadores/sinal-de-vida';
import { AvisosNoLog, AvisosTelegram } from '../adaptadores/telegram';
import { AdaptadorVmix } from '../adaptadores/vmix/adaptador-vmix';
import { ClienteVmix } from '../adaptadores/vmix/cliente-vmix';
import { DetectorDeSinal } from '../adaptadores/vmix/detector-de-sinal';
import { acharInput, EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { SnapshotsVmix } from '../adaptadores/vmix/snapshots-vmix';
import {
  diaMes,
  GradeDoDia,
  hora,
  Instante,
  planoNominal,
  PortaAvisos,
  PRAZO_PARA_FECHAR_A_GRADE_MS,
  Problema,
  Tempos,
  validarGrade,
} from '../motor';
import { ConfigPlayout, InputsFixosConfig, lerConfig } from './config';
import { lerGradeJson } from './grade-json';
import { Runtime } from './runtime';

const TIMEOUT_VMIX_MS = 2000;
const TIMEOUT_GC_MS = 1000;
const TIMEOUT_TELEGRAM_MS = 10_000;
const TIMEOUT_SINAL_DE_VIDA_MS = 10_000;
/** Depois de parar, quanto esperar o processo sair sozinho (chamadas em andamento) antes de forçar a saída. */
const SAIDA_FORCADA_MS = 3000;
/** Quanto antes do primeiro item o `Runtime` acorda (o padrão dele; só para o log da partida). */
const PREPARO_MS = 600_000;

const PREFIXO_DO_PLAYOUT = 'PO·';

const USO = `Uso: node dist/runtime/ensaio.js --grade <grade.json> --config <playout.config.json>

  --grade <arquivo>   a grade do dia (modelo em exemplos/grade.json)
  --config <arquivo>  a configuração (modelo em exemplos/playout.config.json)

Rode só numa máquina que não está no ar: o ensaio corta, grava e apaga inputs "PO·" no vMix.
Para parar, Ctrl+C. O guia completo está em ENSAIO.md.`;

export interface DependenciasEnsaio {
  /** Padrão: o console, com data e hora de Brasília. */
  log?: Registrador;
  /** Só para os testes: o endereço do Telegram (o da configuração não tem esse campo). */
  telegramUrlBase?: string;
}

/** O ensaio montado: os adaptadores reais ligados ao `Runtime`, ainda parado. */
export interface Ensaio {
  runtime: Runtime;
  /** Por onde os avisos saem: a fila do Telegram, ou o log. */
  avisos: PortaAvisos;
  /** Liga os laços do runtime e a fila do Telegram. */
  iniciar(): void;
  /** Desliga tudo que tem timer: o runtime e a fila do Telegram. Pode ser chamado mais de uma vez. */
  parar(): void;
}

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

// ---------------------------------------------------------------------------------------------------------------------
// Argumentos
// ---------------------------------------------------------------------------------------------------------------------

/** `--grade` e `--config`, cada um com um arquivo. `{ erro: null }` é o pedido de ajuda. */
export function lerArgumentos(argv: readonly string[]): { grade: string; config: string } | { erro: string | null } {
  const dados: { grade?: string; config?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const opcao = argv[i];
    if (opcao === '--ajuda' || opcao === '-h') return { erro: null };
    if (opcao !== '--grade' && opcao !== '--config') return { erro: `opção desconhecida: ${opcao}` };
    const valor = argv[i + 1];
    if (valor === undefined || valor.startsWith('--')) return { erro: `a opção ${opcao} precisa de um arquivo logo depois` };
    const nome = opcao === '--grade' ? 'grade' : 'config';
    if (dados[nome] !== undefined) return { erro: `a opção ${opcao} foi dada mais de uma vez` };
    dados[nome] = valor;
    i += 1;
  }
  if (dados.grade === undefined) return { erro: 'falta a opção --grade <arquivo>' };
  if (dados.config === undefined) return { erro: 'falta a opção --config <arquivo>' };
  return { grade: dados.grade, config: dados.config };
}

// ---------------------------------------------------------------------------------------------------------------------
// Inputs do vMix
// ---------------------------------------------------------------------------------------------------------------------

/** Os inputs do vMix, um por linha, como `número "título"` (o título aparece como está, com os espaços dobrados). */
export function listarInputs(estado: EstadoVmix): string {
  return estado.inputs.map((i) => `  ${i.number} "${i.title}"`).join('\n');
}

const tabelaDeInputs = (estado: EstadoVmix): string =>
  estado.inputs.length === 0
    ? 'O vMix não tem nenhum input.'
    : `Os inputs que existem no vMix (número "título"):\n${listarInputs(estado)}`;

/** A key do input, ou o motivo de não servir. */
function procurar(estado: EstadoVmix, ref: string): { key: string } | { problema: string } {
  const input = acharInput(estado, ref);
  if (!input) return { problema: `não achei o input "${ref}" no vMix` };
  // O playout apaga como sobra todo input `PO·` que não carregou: um input fixo com esse título sumiria.
  if (input.title.startsWith(PREFIXO_DO_PLAYOUT)) {
    return {
      problema: `o input ${input.number} "${input.title}" tem título começando por "${PREFIXO_DO_PLAYOUT}", que é só dos inputs que o playout cria e apaga; renomeie-o no vMix`,
    };
  }
  return { key: input.key };
}

/**
 * A key do input que `ref` (número, key ou título, sem diferença de maiúsculas e espaços repetidos) designa. Não achou:
 * erro que lista `número "título"` de todos os inputs do vMix, como o spike S1.
 */
export function resolverInput(estado: EstadoVmix, ref: string): string {
  const achado = procurar(estado, ref);
  if ('problema' in achado) throw new Error(`${achado.problema}.\n${tabelaDeInputs(estado)}`);
  return achado.key;
}

const PAPEIS: Array<[keyof InputsFixosConfig, string]> = [
  ['redeMinas', 'Rede Minas'],
  ['contingencia', 'contingência'],
  ['telaSeguranca', 'tela de segurança'],
];

/** Os três inputs fixos da configuração trocados por key; todos os que não servem vão numa só mensagem. */
function resolverFixos(estado: EstadoVmix, inputs: InputsFixosConfig): InputsFixosConfig {
  const keys = {} as InputsFixosConfig;
  const problemas: string[] = [];
  for (const [papel] of PAPEIS) {
    const achado = procurar(estado, inputs[papel]);
    if ('problema' in achado) problemas.push(`  - vmix.inputs.${papel}: ${achado.problema}`);
    else keys[papel] = achado.key;
  }
  if (problemas.length > 0) {
    throw new Error(`Input fixo da configuração com problema:\n${problemas.join('\n')}\n${tabelaDeInputs(estado)}`);
  }
  for (let i = 0; i < PAPEIS.length; i++) {
    for (let j = i + 1; j < PAPEIS.length; j++) {
      if (keys[PAPEIS[i][0]] === keys[PAPEIS[j][0]]) {
        throw new Error(
          `vmix.inputs.${PAPEIS[i][0]} e vmix.inputs.${PAPEIS[j][0]} apontam para o mesmo input; cada papel precisa do seu`,
        );
      }
    }
  }
  return keys;
}

// ---------------------------------------------------------------------------------------------------------------------
// Grade
// ---------------------------------------------------------------------------------------------------------------------

const TEXTO_DO_PROBLEMA: Record<Exclude<Problema['tipo'], 'gradeVazia' | 'dataInvalida'>, string> = {
  primeiroNaoFixo: 'o primeiro item da grade precisa ter horário fixo (não pode ser "emSeguida")',
  idDuplicado: 'id repetido (cada item precisa de um id só dele)',
  valorInvalido: 'horário ou duração que não é um número válido',
  fixosForaDeOrdem: 'horário fixo fora de ordem (precisa ser depois do horário fixo do item anterior)',
  limiteInvalido: 'o limite da live precisa ser depois do início dela',
  duracaoInvalida: 'a duração do arquivo precisa ser maior que zero',
  gcInvalido: 'GC com deslocamento negativo ou duração zero',
};

function descreverProblema(problema: Problema): string {
  if (problema.tipo === 'gradeVazia') return 'a grade está sem itens';
  if (problema.tipo === 'dataInvalida') return 'a data da grade não está no formato AAAA-MM-DD';
  return `item "${problema.itemId}": ${TEXTO_DO_PROBLEMA[problema.tipo]}`;
}

/**
 * Confere a grade como o `Motor` faz ao nascer (`validarGrade` e a linha nominal), para o erro aparecer na partida e
 * não só no log de horas depois. Devolve o fim previsto da grade.
 */
function conferirGrade(grade: GradeDoDia, tempos: Tempos): Instante {
  const problemas = [...new Set(validarGrade(grade).map(descreverProblema))];
  if (problemas.length > 0) {
    throw new Error(
      `A grade tem ${problemas.length} problema${problemas.length > 1 ? 's' : ''}:\n${problemas.map((p) => `  - ${p}`).join('\n')}`,
    );
  }
  try {
    return Math.max(...planoNominal(grade, tempos).janelas.map((janela) => janela.fim));
  } catch (erro) {
    throw new Error(`O motor não conseguiu montar a linha do tempo desta grade: ${motivoDe(erro)}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Montagem
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Liga os adaptadores reais ao `Runtime`: vMix, NTV-GC, avisos (Telegram com fila, ou o log), snapshots do detector de
 * sinal e sinal de vida. `config.vmix.inputs` já são keys (ver `prepararEnsaio`). Não faz nenhuma chamada: só `iniciar`
 * liga os laços, e o runtime só mexe no vMix a partir de 10 min antes do primeiro item.
 */
export function montarEnsaio(config: ConfigPlayout, grade: GradeDoDia, deps: DependenciasEnsaio = {}): Ensaio {
  const log = deps.log ?? registradorConsole;
  const cliente = new ClienteVmix({ url: config.vmix.url, timeoutMs: TIMEOUT_VMIX_MS });
  const vmix = new AdaptadorVmix(cliente, config.vmix.inputs, { log });
  const gc = new AdaptadorGc({ url: config.ntvGc.url, timeoutMs: TIMEOUT_GC_MS });
  const telegram = config.telegram
    ? new AvisosTelegram({
        token: config.telegram.token,
        chatId: config.telegram.chatId,
        urlBase: deps.telegramUrlBase,
        timeoutMs: TIMEOUT_TELEGRAM_MS,
        log,
      })
    : null;
  const avisos: PortaAvisos = telegram ?? new AvisosNoLog(log);
  const snapshots = new SnapshotsVmix(cliente, config.vmix.pastaSnapshots, { log });
  const sinalDeVida = config.sinalDeVida
    ? new SinalDeVida({ url: config.sinalDeVida.url, timeoutMs: TIMEOUT_SINAL_DE_VIDA_MS, log })
    : null;

  const runtime = new Runtime({
    fonte: { gradeEm: () => grade },
    portas: { vmix, gc, avisos },
    vmix: { estado: () => cliente.estado(), removerOrfaos: () => vmix.removerOrfaos() },
    criarDetector: (inputs, aoMudar) => new DetectorDeSinal(inputs, snapshots, aoMudar, { log }),
    sinalDeVida,
    log,
    tempos: config.tempos,
  });

  return {
    runtime,
    avisos,
    iniciar() {
      telegram?.iniciar();
      runtime.iniciar();
    },
    parar() {
      runtime.parar();
      telegram?.parar();
    },
  };
}

/**
 * Tudo do ensaio menos o arquivo e o processo: lê a configuração e a grade (JSON já lido), consulta o estado do vMix
 * uma vez, troca os inputs fixos e os SRT das lives por key, confere a grade com o motor e monta o ensaio (ainda
 * parado). Qualquer problema lança um `Error` com a mensagem pronta para o operador.
 *
 * Essa leitura única do vMix, na partida, é a única chamada fora da grade em andamento.
 */
export async function prepararEnsaio(
  configJson: unknown,
  gradeJson: unknown,
  deps: DependenciasEnsaio = {},
): Promise<Ensaio> {
  const log = deps.log ?? registradorConsole;
  const config = lerConfig(configJson);

  let estado: EstadoVmix;
  try {
    estado = await new ClienteVmix({ url: config.vmix.url, timeoutMs: TIMEOUT_VMIX_MS }).estado();
  } catch (erro) {
    throw new Error(
      `Não consegui ler o estado do vMix em ${config.vmix.url} (${motivoDe(erro)}). ` +
        'Confira se o vMix está aberto e se a API web está ligada (Settings > Web Controller).',
    );
  }

  const inputs = resolverFixos(estado, config.vmix.inputs);
  const grade = lerGradeJson(gradeJson, (ref) => resolverInput(estado, ref));
  const fimDaGrade = conferirGrade(grade, config.tempos);

  resumirPartida(log, config, estado, inputs, grade, fimDaGrade);
  return montarEnsaio({ ...config, vmix: { ...config.vmix, inputs } }, grade, deps);
}

/** O que a partida entendeu, para o operador conferir. Nunca o token nem a URL do sinal de vida. */
function resumirPartida(
  log: Registrador,
  config: ConfigPlayout,
  estado: EstadoVmix,
  inputs: InputsFixosConfig,
  grade: GradeDoDia,
  fimDaGrade: Instante,
): void {
  const info = (msg: string): void => escreverNoLog(log, 'info', msg);
  const descrever = (key: string): string => {
    const input = estado.inputs.find((i) => i.key === key);
    return input ? `${input.number} "${input.title}"` : key;
  };

  info(`vMix em ${config.vmix.url}: versão ${estado.versao}, ${estado.inputs.length} inputs`);
  info(`Inputs fixos: ${PAPEIS.map(([papel, nome]) => `${nome} = ${descrever(inputs[papel])}`).join('; ')}`);
  for (const item of grade.itens) {
    if (item.tipo === 'live') info(`Input da live "${item.nome}": ${descrever(item.inputSrt)}`);
  }
  info(`Avisos: ${config.telegram ? 'pelo Telegram' : 'só no log (sem Telegram na configuração)'}`);
  info(`Sinal de vida: ${config.sinalDeVida ? 'ligado' : 'desligado'}`);

  const primeiro = grade.itens[0].inicio;
  const dia = diaMes(grade.data);
  const prazo = fimDaGrade + PRAZO_PARA_FECHAR_A_GRADE_MS;
  if (Date.now() >= prazo) {
    escreverNoLog(
      log,
      'erro',
      `A grade de ${dia} já terminou (fim previsto às ${hora(fimDaGrade)}): o ensaio não vai fazer nada. Confira a data da grade.`,
    );
  } else if (Date.now() >= fimDaGrade) {
    // Até 30 min depois do fim o motor ainda fecha a grade (o serviço pode ter caído no fim): o vMix é tocado.
    escreverNoLog(
      log,
      'erro',
      `A grade de ${dia} já terminou (fim previsto às ${hora(fimDaGrade)}): o ensaio só fecha a grade (Rede Minas no ar, ` +
        `gravação parada, GCs fora do ar), tentando até as ${hora(prazo)}, e depois fica quieto. Confira a data da grade.`,
    );
  } else if (primeiro.tipo === 'fixo') {
    info(
      `Grade de ${dia}: ${grade.itens.length === 1 ? '1 item' : `${grade.itens.length} itens`}, primeiro às ${hora(primeiro.horario)}, ` +
        `fim previsto às ${hora(fimDaGrade)}`,
    );
    const acorda = primeiro.horario - PREPARO_MS;
    if (Date.now() < acorda) info(`Nada é feito no vMix antes das ${hora(acorda)} (10 min antes do primeiro item)`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Linha de comando
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Lê um arquivo JSON. O erro de sintaxe do `JSON.parse` pode trazer um pedaço do texto (e a configuração tem o token
 * do Telegram): só a linha e a coluna vão para a mensagem.
 */
export async function lerJson(arquivo: string, rotulo: string): Promise<unknown> {
  let conteudo: string;
  try {
    conteudo = await readFile(arquivo, 'utf8');
  } catch (erro) {
    throw new Error(`Não consegui ler o arquivo de ${rotulo} "${arquivo}": ${motivoDe(erro)}`);
  }
  try {
    // O Bloco de Notas antigo grava o UTF-8 com uma marca no começo, que o JSON não aceita.
    return JSON.parse(conteudo.replace(/^\uFEFF/, '')) as unknown;
  } catch (erro) {
    const texto = motivoDe(erro);
    const onde = /line (\d+) column (\d+)/.exec(texto);
    const posicao = /position (\d+)/.exec(texto);
    const ponto = onde ? ` (linha ${onde[1]}, coluna ${onde[2]})` : posicao ? ` (posição ${posicao[1]})` : '';
    const dica = /escape/i.test(texto)
      ? ' No Windows, escreva cada barra invertida duas vezes ("C:\\\\videos\\\\a.mp4") ou use barras normais ("C:/videos/a.mp4").'
      : ' Confira as vírgulas, as aspas e as chaves perto desse ponto.';
    throw new Error(`O arquivo de ${rotulo} "${arquivo}" não é um JSON válido${ponto}.${dica}`);
  }
}

export interface DependenciasMain {
  /** De onde vêm Ctrl+C e SIGTERM. Padrão: o `process`. */
  sinais?: Pick<NodeJS.Process, 'once'>;
  /** O log do ensaio rodando. Padrão: o console. */
  log?: Registrador;
}

/** A linha de comando: devolve o código de saída (0 parou com Ctrl+C, 1 erro na partida, 2 argumentos errados). */
export async function main(argv: readonly string[], deps: DependenciasMain = {}): Promise<number> {
  const sinais = deps.sinais ?? process;
  const log = deps.log ?? registradorConsole;
  const argumentos = lerArgumentos(argv);
  if ('erro' in argumentos) {
    if (argumentos.erro === null) {
      console.log(USO);
      return 0;
    }
    console.error(`Erro: ${argumentos.erro}\n\n${USO}`);
    return 2;
  }

  let ensaio: Ensaio;
  try {
    const config = await lerJson(argumentos.config, 'configuração');
    const grade = await lerJson(argumentos.grade, 'grade');
    ensaio = await prepararEnsaio(config, grade, { log });
  } catch (erro) {
    console.error(`Erro: ${motivoDe(erro)}`);
    return 1;
  }

  // Os timers do runtime e da fila do Telegram não seguram o processo (são `unref`): este segura, até o sinal.
  const segurar = setInterval(() => undefined, 60_000);
  const sinal = new Promise<NodeJS.Signals>((resolve) => {
    sinais.once('SIGINT', resolve);
    sinais.once('SIGTERM', resolve);
  });
  ensaio.iniciar();
  escreverNoLog(log, 'info', 'Ensaio rodando. Para parar, aperte Ctrl+C.');

  const recebido = await sinal;
  escreverNoLog(log, 'info', `Recebi ${recebido}: parando o ensaio.`);
  ensaio.parar();
  clearInterval(segurar);
  escreverNoLog(log, 'info', 'Ensaio parado.');
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (codigo) => {
      process.exitCode = codigo;
      // Uma chamada ao vMix ou ao Telegram ainda em andamento termina sozinha em segundos; passado isso, sai assim mesmo.
      setTimeout(() => process.exit(codigo), SAIDA_FORCADA_MS).unref();
    },
    (erro: unknown) => {
      console.error(`Erro inesperado: ${motivoDe(erro)}`);
      process.exit(1);
    },
  );
}
