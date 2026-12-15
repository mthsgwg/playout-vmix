import { XMLParser } from 'fast-xml-parser';

/** Um input do vMix como o playout o enxerga. Número, key e título identificam; medidores ausentes valem 0. */
export interface InputVmix {
  key: string;
  number: number;
  title: string;
  /**
   * O nome do input, sem o que o vMix junta a ele no `title`: numa lista (`VideoList`) o `title` é
   * `<nome> - <arquivo da vez>` e muda a cada arquivo, o `shortTitle` fica `<nome>`. Nos outros inputs é igual ao
   * `title`. Ausente quando o XML não traz o atributo.
   */
  shortTitle?: string;
  type: string;
  state: string;
  posicaoMs: number;
  duracaoMs: number;
  meterF1: number;
  meterF2: number;
}

export interface EstadoVmix {
  versao: string;
  edicao: string;
  inputs: InputVmix[];
  /** Número do input no programa; `null` se o XML não diz. */
  ativo: number | null;
  externo: boolean;
  gravando: boolean;
}

// Mesmas opções do `vmix-state.parser.ts` do NTV-GC: atributos com prefixo `@_` e tudo como texto, porque
// o vMix manda `True`/`False` e números como strings e a conversão é nossa.
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
});

type No = Record<string, unknown>;

function ehNo(valor: unknown): valor is No {
  return typeof valor === 'object' && valor !== null;
}

/** Texto de uma tag; quando a tag tem atributos (`<recording duration="9">True</recording>`) vem em `#text`. */
function textoDe(valor: unknown): string {
  if (typeof valor === 'string') return valor;
  if (ehNo(valor) && typeof valor['#text'] === 'string') return valor['#text'];
  return '';
}

function numeroDe(valor: unknown): number {
  const n = typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : NaN;
  return Number.isFinite(n) ? n : 0;
}

function textoAtributo(no: No, nome: string): string {
  const valor = no[`@_${nome}`];
  return typeof valor === 'string' ? valor : '';
}

function converterInput(no: No): InputVmix {
  const shortTitle = no['@_shortTitle'];
  return {
    key: textoAtributo(no, 'key'),
    number: numeroDe(no['@_number']),
    title: textoAtributo(no, 'title'),
    ...(typeof shortTitle === 'string' ? { shortTitle } : {}),
    type: textoAtributo(no, 'type'),
    state: textoAtributo(no, 'state'),
    posicaoMs: numeroDe(no['@_position']),
    duracaoMs: numeroDe(no['@_duration']),
    meterF1: numeroDe(no['@_meterF1']),
    meterF2: numeroDe(no['@_meterF2']),
  };
}

const verdadeiro = (valor: unknown): boolean => textoDe(valor).trim().toLowerCase() === 'true';

/**
 * Converte o XML de `GET /api/` do vMix. Resposta sem a raiz `<vmix>` ou sem `<version>` não é estado: lança em
 * vez de devolver vazio. Um XML truncado ou parcial nunca pode parecer "o input PO· sumiu" (o que levaria a
 * carregar o arquivo de novo).
 */
export function lerEstadoVmix(xml: string): EstadoVmix {
  const raiz: unknown = parser.parse(xml)?.vmix;
  if (!ehNo(raiz)) throw new Error('resposta do vMix sem a raiz <vmix>: não é o estado');
  if (textoDe(raiz.version).trim() === '') throw new Error('resposta do vMix sem <version>: estado parcial ou truncado');

  const inputs = ehNo(raiz.inputs) ? raiz.inputs.input : undefined;
  // Um único <input> vira objeto, não lista.
  const lista: unknown[] = Array.isArray(inputs) ? inputs : inputs === undefined ? [] : [inputs];

  const ativoTexto = textoDe(raiz.active).trim();
  const ativo = ativoTexto !== '' && Number.isFinite(Number(ativoTexto)) ? Number(ativoTexto) : null;

  return {
    versao: textoDe(raiz.version).trim(),
    edicao: textoDe(raiz.edition).trim(),
    inputs: lista.filter(ehNo).map(converterInput),
    ativo,
    externo: verdadeiro(raiz.external),
    gravando: verdadeiro(raiz.recording),
  };
}

const normalizar = (texto: string): string => texto.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Por número, key, título exato, título normalizado (espaços repetidos e maiúsculas ignorados), `shortTitle` exato ou
 * `shortTitle` normalizado, nessa ordem de prioridade: o número `2` acha o input 2 mesmo que outro tenha o título "2".
 * O `shortTitle` acha uma lista pelo nome dela (`CONTINGENCIA`), com qualquer arquivo da vez no título
 * (`CONTINGENCIA - Vinheta 1.mp4`).
 */
export function acharInput(estado: EstadoVmix, ref: string): InputVmix | undefined {
  const r = ref.trim();
  if (r === '') return undefined;
  const { inputs } = estado;
  const numero = /^\d+$/.test(r) ? Number(r) : undefined;
  return (
    (numero === undefined ? undefined : inputs.find((i) => i.number === numero)) ??
    inputs.find((i) => i.key === r) ??
    inputs.find((i) => i.title === ref) ??
    inputs.find((i) => normalizar(i.title) === normalizar(r)) ??
    inputs.find((i) => i.shortTitle === ref) ??
    inputs.find((i) => i.shortTitle !== undefined && normalizar(i.shortTitle) === normalizar(r))
  );
}

/**
 * O que o vMix mostra do vídeo da vez de uma lista (`VideoList`) que o playout quer no ar: `foraDoPrograma` (o input não
 * existe ou não é o do programa: nada a anotar), `semLeitura` (está no programa, mas o XML não deixa calcular quando o
 * vídeo acaba) ou `video` (começou em `inicio` e acaba em `fim`, em ms do relógio de quem leu).
 */
export type LeituraDoVideo =
  | { tipo: 'foraDoPrograma' }
  | { tipo: 'semLeitura'; motivo: string }
  | { tipo: 'video'; inicio: number; fim: number };

/**
 * O vídeo da vez do input `referencia` (achado como `acharInput`) no programa: a `position` e a `duration` de uma lista
 * são as do vídeo da vez, e `lido` é o instante em que o estado foi lido. Só vale com a lista tocando (`Running`) e com
 * duração; senão `semLeitura`, com o motivo para o log.
 */
export function videoDaVez(estado: EstadoVmix, referencia: string, lido: number): LeituraDoVideo {
  const input = acharInput(estado, referencia);
  if (!input || estado.ativo !== input.number) return { tipo: 'foraDoPrograma' };
  if (input.state !== 'Running') return { tipo: 'semLeitura', motivo: `parada (${input.state})` };
  if (input.duracaoMs <= 0) return { tipo: 'semLeitura', motivo: 'sem duração' };
  const inicio = lido - input.posicaoMs;
  return { tipo: 'video', inicio, fim: inicio + input.duracaoMs };
}
