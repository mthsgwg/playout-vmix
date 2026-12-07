import { TEMPOS_PADRAO, Tempos } from '../motor';
import { erroNoCampo, juntar, objeto, Objeto, somenteCampos, texto, textoOuNumero } from './campos';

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
  };
  ntvGc: { url: string };
  /** `null` = os avisos vão só para o log. */
  telegram: { token: string; chatId: string } | null;
  /** `null` = sem sinal de vida externo. */
  sinalDeVida: { url: string } | null;
  /** Sempre completo: `TEMPOS_PADRAO` com o que a configuração sobrescreveu. */
  tempos: Tempos;
}

export const VMIX_URL_PADRAO = 'http://127.0.0.1:8088';
export const NTV_GC_URL_PADRAO = 'http://localhost:3100/api';
/** Relativa à pasta de onde o ensaio roda. */
export const PASTA_SNAPSHOTS_PADRAO = 'snapshots';

const PAPEIS: Array<keyof InputsFixosConfig> = ['redeMinas', 'contingencia', 'telaSeguranca'];

/**
 * `playout.config.json` (ver `exemplos/playout.config.json`) para `ConfigPlayout`. Só os três inputs fixos são
 * obrigatórios; o resto tem padrão. Campo inválido ou desconhecido lança um `Error` com o caminho do campo.
 *
 * O arquivo pode ter o token do Telegram e a chave do monitor: **nenhuma mensagem de erro daqui repete o que foi
 * escrito num campo**, só o caminho dele.
 */
export function lerConfig(json: unknown): ConfigPlayout {
  const raiz = objeto(json, '');
  somenteCampos(raiz, '', ['vmix', 'ntvGc', 'telegram', 'sinalDeVida', 'tempos']);
  return {
    vmix: lerVmix(raiz.vmix),
    ntvGc: lerNtvGc(raiz.ntvGc),
    telegram: lerTelegram(raiz.telegram),
    sinalDeVida: lerSinalDeVida(raiz.sinalDeVida),
    tempos: lerTempos(raiz.tempos),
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

function lerVmix(valor: unknown): ConfigPlayout['vmix'] {
  const vmix = bloco(valor, 'vmix', ['url', 'inputs', 'pastaSnapshots']);
  const inputs = bloco(vmix.inputs, 'vmix.inputs', PAPEIS);
  return {
    url: url(vmix.url, 'vmix.url', VMIX_URL_PADRAO),
    inputs: {
      redeMinas: textoOuNumero(inputs.redeMinas, 'vmix.inputs.redeMinas'),
      contingencia: textoOuNumero(inputs.contingencia, 'vmix.inputs.contingencia'),
      telaSeguranca: textoOuNumero(inputs.telaSeguranca, 'vmix.inputs.telaSeguranca'),
    },
    pastaSnapshots: vmix.pastaSnapshots === undefined ? PASTA_SNAPSHOTS_PADRAO : texto(vmix.pastaSnapshots, 'vmix.pastaSnapshots'),
  };
}

function lerNtvGc(valor: unknown): ConfigPlayout['ntvGc'] {
  const ntvGc = bloco(valor, 'ntvGc', ['url']);
  return { url: url(ntvGc.url, 'ntvGc.url', NTV_GC_URL_PADRAO) };
}

function lerTelegram(valor: unknown): ConfigPlayout['telegram'] {
  if (valor === undefined || valor === null) return null;
  const telegram = bloco(valor, 'telegram', ['token', 'chatId']);
  return { token: texto(telegram.token, 'telegram.token'), chatId: textoOuNumero(telegram.chatId, 'telegram.chatId') };
}

function lerSinalDeVida(valor: unknown): ConfigPlayout['sinalDeVida'] {
  if (valor === undefined || valor === null) return null;
  const sinal = bloco(valor, 'sinalDeVida', ['url']);
  return { url: url(sinal.url, 'sinalDeVida.url') };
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
