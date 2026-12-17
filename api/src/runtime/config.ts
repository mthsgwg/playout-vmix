import { hostname } from 'node:os';
import { TEMPOS_PADRAO, Tempos } from '../motor';
import { erroNoCampo, juntar, lista, objeto, Objeto, somenteCampos, texto, textoOuNumero } from './campos';

/** Os inputs fixos do preset, como a configuração os escreve: número, key ou título (o ensaio os troca por key). */
export interface InputsFixosConfig {
  redeMinas: string;
  contingencia: string;
  telaSeguranca: string;
}

export interface ConfigPlayout {
  vmix: {
    url: string;
    inputs: InputsFixosConfig;
    /** Pasta local à máquina do vMix, só do playout: os snapshots do detector de sinal vão e são apagados aqui. */
    pastaSnapshots: string;
    /** Onde o vMix grava; a conferência confere o espaço livre dela. `null` = não configurada, espaço não conferido. */
    pastaGravacoes: string | null;
    /**
     * Como o playout reabre o vMix quando ele fecha ou trava: ele só dispara a tarefa agendada do Windows (`tarefa`),
     * que fecha o vMix (`programa`) e o abre de novo com o `preset`. `null` = o playout não reabre o vMix.
     */
    reabrir: { tarefa: string; programa: string; preset: string } | null;
  };
  ntvGc: { url: string };
  /** Sempre completo: `TEMPOS_PADRAO` com o que a configuração sobrescreveu. */
  tempos: Tempos;
  servico: {
    /** Porta em que o serviço ouve (0.0.0.0). */
    porta: number;
    /** Arquivo SQLite, relativo à pasta de onde o serviço roda; a pasta é criada na partida. */
    banco: string;
  };
  midia: {
    /** Executável do ffprobe (nome no PATH ou caminho inteiro): a duração dos vídeos vem dele. */
    ffprobe: string;
    /**
     * Executável do ffmpeg (nome no PATH ou caminho inteiro): o detector de sinal compara os snapshots por ele, para
     * ver a imagem congelada na origem. Sem ele, só snapshots idênticos contam como imagem parada.
     */
    ffmpeg: string;
    /** As pastas que as telas podem navegar para escolher vídeos. Lista vazia: só digitando o caminho. */
    pastas: string[];
  };
  conferencia: {
    /** A conferência semanal da grade da semana seguinte. */
    semanal: {
      /** 0 (domingo) a 6 (sábado). */
      diaSemana: number;
      /** `HH:MM`, hora de Brasília. */
      horario: string;
    };
    /** Abaixo disso de espaço livre na pasta de gravações, a conferência avisa. */
    espacoMinimoGb: number;
  };
}

export const VMIX_URL_PADRAO = 'http://127.0.0.1:8088';
export const TAREFA_REABRIR_PADRAO = 'PlayoutReabrirVmix';
export const NTV_GC_URL_PADRAO = 'http://localhost:3100/api';
/** Relativa à pasta de onde o ensaio roda. */
export const PASTA_SNAPSHOTS_PADRAO = 'snapshots';
export const PORTA_PADRAO = 3200;
/** Relativo à pasta de onde o serviço roda. */
export const BANCO_PADRAO = 'dados/playout.sqlite';
export const FFPROBE_PADRAO = 'ffprobe';
export const FFMPEG_PADRAO = 'ffmpeg';
/** Sexta-feira. */
export const DIA_DA_CONFERENCIA_PADRAO = 5;
export const HORARIO_DA_CONFERENCIA_PADRAO = '18:00';
export const ESPACO_MINIMO_GB_PADRAO = 50;

const PAPEIS: Array<keyof InputsFixosConfig> = ['redeMinas', 'contingencia', 'telaSeguranca'];
const HOSTS_DESTA_MAQUINA = ['127.0.0.1', 'localhost', '::1'];

/**
 * Os campos da configuração que não valem mais: os avisos e o sinal de vida vão pela central de avisos, configurada no
 * ambiente do serviço (`deploy\avisos.bat`). Continuam aceitos, com qualquer valor, e nunca são lidos: toda
 * configuração instalada tem os dois (o instalador antigo os escrevia como `null`), e sem aceitá-los o serviço não
 * subiria depois do `atualizar`.
 */
const CAMPOS_OBSOLETOS = ['telegram', 'sinalDeVida'] as const;

export interface CampoObsoleto {
  campo: (typeof CAMPOS_OBSOLETOS)[number];
  /** Diferente de `null`: pode guardar um segredo velho (o token do bot, a URL de um monitor). */
  comValor: boolean;
}

/** O que foi para o lugar de cada campo obsoleto, para a mensagem. */
const NO_LUGAR_DE: Record<CampoObsoleto['campo'], string> = {
  telegram: 'os avisos vão pela central de avisos',
  sinalDeVida: 'o sinal de vida vai pela central de avisos',
};

/** Os campos obsoletos que o JSON da configuração tem, na ordem de `CAMPOS_OBSOLETOS`. Raiz que não é objeto: nada. */
export function camposObsoletos(raiz: unknown): CampoObsoleto[] {
  if (typeof raiz !== 'object' || raiz === null || Array.isArray(raiz)) return [];
  const campos = raiz as Objeto;
  return CAMPOS_OBSOLETOS.filter((campo) => Object.hasOwn(campos, campo)).map((campo) => ({
    campo,
    comValor: campos[campo] !== null,
  }));
}

/** A linha que diz que o campo não vale mais (a partida do serviço, o `conferir-config`). Nunca repete o valor. */
export function textoDoCampoObsoleto({ campo, comValor }: CampoObsoleto): string {
  const texto = `o campo "${campo}" não é mais usado (${NO_LUGAR_DE[campo]})`;
  return comValor ? `${texto} e guarda um segredo velho: apague-o` : texto;
}

/**
 * `playout.config.json` (ver `exemplos/playout.config.json`) para `ConfigPlayout`. Só os três inputs fixos são
 * obrigatórios; o resto tem padrão. Campo inválido ou desconhecido lança um `Error` com o caminho do campo. Os campos
 * obsoletos (`camposObsoletos`) são aceitos com qualquer valor e ignorados.
 *
 * O arquivo instalado pode ter ainda o token do Telegram e a URL de um monitor nos campos obsoletos: **nenhuma mensagem
 * de erro daqui repete o que foi escrito num campo**, só o caminho dele.
 */
export function lerConfig(json: unknown): ConfigPlayout {
  const raiz = objeto(json, '');
  somenteCampos(raiz, '', ['vmix', 'ntvGc', ...CAMPOS_OBSOLETOS, 'tempos', 'servico', 'midia', 'conferencia']);
  return {
    vmix: lerVmix(raiz.vmix),
    ntvGc: lerNtvGc(raiz.ntvGc),
    tempos: lerTempos(raiz.tempos),
    servico: lerServico(raiz.servico),
    midia: lerMidia(raiz.midia),
    conferencia: lerConferencia(raiz.conferencia),
  };
}

/** Um bloco que pode faltar: falta vale `{}`, para o erro dos campos obrigatórios dizer o caminho do campo. */
function bloco(valor: unknown, caminho: string, aceitos: readonly string[]): Objeto {
  const o = valor === undefined ? {} : objeto(valor, caminho);
  somenteCampos(o, caminho, aceitos);
  return o;
}

function url(valor: unknown, caminho: string, padrao?: string): string {
  const endereco = valor === undefined && padrao !== undefined ? padrao : texto(valor, caminho);
  let protocolo = '';
  try {
    protocolo = new URL(endereco).protocol;
  } catch {
    // cai na recusa abaixo
  }
  if (protocolo !== 'http:' && protocolo !== 'https:') {
    throw erroNoCampo(caminho, 'endereço inválido; escreva a URL inteira, começando por http:// ou https://');
  }
  return endereco;
}

/** Texto não vazio; o que falta vale o padrão. */
function textoOuPadrao(valor: unknown, caminho: string, padrao: string): string {
  return valor === undefined ? padrao : texto(valor, caminho);
}

/** Número que passa em `serve`; o que falta vale o padrão. A mensagem diz o que se espera, nunca o que veio. */
function numero(valor: unknown, caminho: string, padrao: number, serve: (n: number) => boolean, esperado: string): number {
  if (valor === undefined) return padrao;
  if (typeof valor !== 'number' || !serve(valor)) throw erroNoCampo(caminho, `deve ser ${esperado}`);
  return valor;
}

/**
 * O nome do processo de um programa, como o Windows o mostra: o nome do arquivo depois da última `\` ou `/`
 * (`C:\Program Files (x86)\vMix\vMix64.exe` vale `vMix64.exe`), em qualquer sistema.
 */
export function nomeDoProcesso(programa: string): string {
  return programa.slice(Math.max(programa.lastIndexOf('\\'), programa.lastIndexOf('/')) + 1);
}

const EXEMPLO_DO_PROGRAMA = 'C:\\\\Program Files (x86)\\\\vMix\\\\vMix64.exe';

/** `vmix.reabrir`: ausente ou `null` desliga; `programa` e `preset` são obrigatórios. */
function lerReabrir(valor: unknown): ConfigPlayout['vmix']['reabrir'] {
  if (valor === undefined || valor === null) return null;
  const reabrir = bloco(valor, 'vmix.reabrir', ['tarefa', 'programa', 'preset']);
  const programa = texto(reabrir.programa, 'vmix.reabrir.programa');
  const processo = nomeDoProcesso(programa);
  // O nome do processo vai entre aspas simples num filtro do PowerShell: uma aspa dentro dele quebraria o filtro.
  if (!/.\.exe$/i.test(processo) || processo.includes("'")) {
    throw erroNoCampo(
      'vmix.reabrir.programa',
      `deve ser o caminho do .exe do vMix (por exemplo "${EXEMPLO_DO_PROGRAMA}")`,
    );
  }
  return {
    tarefa: textoOuPadrao(reabrir.tarefa, 'vmix.reabrir.tarefa', TAREFA_REABRIR_PADRAO),
    programa,
    preset: texto(reabrir.preset, 'vmix.reabrir.preset'),
  };
}

/** O host de uma URL já validada: sem os colchetes do IPv6 e em minúsculas (como o `URL` o devolve). */
function hostDaUrl(endereco: string): string {
  return new URL(endereco).hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

function lerVmix(valor: unknown): ConfigPlayout['vmix'] {
  const vmix = bloco(valor, 'vmix', ['url', 'inputs', 'pastaSnapshots', 'pastaGravacoes', 'reabrir']);
  const inputs = bloco(vmix.inputs, 'vmix.inputs', PAPEIS);
  const endereco = url(vmix.url, 'vmix.url', VMIX_URL_PADRAO);
  const reabrir = lerReabrir(vmix.reabrir);
  // Reabrir o vMix é fechar e abrir um programa desta máquina: com o vMix em outra, o playout mexeria no errado.
  if (reabrir !== null && ![...HOSTS_DESTA_MAQUINA, hostname().toLowerCase()].includes(hostDaUrl(endereco))) {
    throw erroNoCampo(
      'vmix.reabrir',
      'com ele, vmix.url precisa apontar para esta máquina (127.0.0.1, localhost ou o nome dela): ' +
        'o playout não fecha nem abre o vMix de outra máquina',
    );
  }
  return {
    url: endereco,
    inputs: {
      redeMinas: textoOuNumero(inputs.redeMinas, 'vmix.inputs.redeMinas'),
      contingencia: textoOuNumero(inputs.contingencia, 'vmix.inputs.contingencia'),
      telaSeguranca: textoOuNumero(inputs.telaSeguranca, 'vmix.inputs.telaSeguranca'),
    },
    pastaSnapshots: textoOuPadrao(vmix.pastaSnapshots, 'vmix.pastaSnapshots', PASTA_SNAPSHOTS_PADRAO),
    pastaGravacoes:
      vmix.pastaGravacoes === undefined || vmix.pastaGravacoes === null ? null : texto(vmix.pastaGravacoes, 'vmix.pastaGravacoes'),
    reabrir,
  };
}

function lerNtvGc(valor: unknown): ConfigPlayout['ntvGc'] {
  const ntvGc = bloco(valor, 'ntvGc', ['url']);
  return { url: url(ntvGc.url, 'ntvGc.url', NTV_GC_URL_PADRAO) };
}

function lerTempos(valor: unknown): Tempos {
  const tempos = bloco(valor, 'tempos', Object.keys(TEMPOS_PADRAO));
  const lidos: Tempos = { ...TEMPOS_PADRAO };
  for (const chave of Object.keys(TEMPOS_PADRAO) as Array<keyof Tempos>) {
    const ms = tempos[chave];
    if (ms === undefined) continue;
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
      throw erroNoCampo(juntar('tempos', chave), 'deve ser um número de milissegundos, zero ou mais');
    }
    lidos[chave] = ms;
  }
  return lidos;
}

function lerServico(valor: unknown): ConfigPlayout['servico'] {
  const servico = bloco(valor, 'servico', ['porta', 'banco']);
  return {
    porta: numero(
      servico.porta,
      'servico.porta',
      PORTA_PADRAO,
      (n) => Number.isInteger(n) && n >= 1 && n <= 65535,
      'um número inteiro de 1 a 65535',
    ),
    banco: textoOuPadrao(servico.banco, 'servico.banco', BANCO_PADRAO),
  };
}

/** Lista de caminhos, cada um texto não vazio; o que falta vale lista vazia. */
function pastasDeMidia(valor: unknown): string[] {
  if (valor === undefined) return [];
  return lista(valor, 'midia.pastas').map((pasta, i) => texto(pasta, `midia.pastas[${i}]`));
}

function lerMidia(valor: unknown): ConfigPlayout['midia'] {
  const midia = bloco(valor, 'midia', ['ffprobe', 'ffmpeg', 'pastas']);
  return {
    ffprobe: textoOuPadrao(midia.ffprobe, 'midia.ffprobe', FFPROBE_PADRAO),
    ffmpeg: textoOuPadrao(midia.ffmpeg, 'midia.ffmpeg', FFMPEG_PADRAO),
    pastas: pastasDeMidia(midia.pastas),
  };
}

const HORARIO = /^([01]\d|2[0-3]):[0-5]\d$/;

function lerConferencia(valor: unknown): ConfigPlayout['conferencia'] {
  const conferencia = bloco(valor, 'conferencia', ['semanal', 'espacoMinimoGb']);
  const semanal = bloco(conferencia.semanal, 'conferencia.semanal', ['diaSemana', 'horario']);
  const horario = semanal.horario === undefined ? HORARIO_DA_CONFERENCIA_PADRAO : semanal.horario;
  if (typeof horario !== 'string' || !HORARIO.test(horario)) {
    throw erroNoCampo('conferencia.semanal.horario', 'deve ser um horário HH:MM, de 00:00 a 23:59 (por exemplo "18:00")');
  }
  return {
    semanal: {
      diaSemana: numero(
        semanal.diaSemana,
        'conferencia.semanal.diaSemana',
        DIA_DA_CONFERENCIA_PADRAO,
        (n) => Number.isInteger(n) && n >= 0 && n <= 6,
        'um número inteiro de 0 (domingo) a 6 (sábado)',
      ),
      horario,
    },
    espacoMinimoGb: numero(
      conferencia.espacoMinimoGb,
      'conferencia.espacoMinimoGb',
      ESPACO_MINIMO_GB_PADRAO,
      (n) => Number.isFinite(n) && n >= 0,
      'um número de gigabytes, zero ou mais',
    ),
  };
}
