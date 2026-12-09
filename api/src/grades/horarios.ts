import { Instante } from '../motor';
import { erroNoCampo, texto, valorEm } from '../runtime/campos';

/** 'HH:MM:SS', hora de Brasília. */
export type Horario = string;

/** Brasília é −03:00 o ano todo (sem horário de verão): a conta é uma subtração fixa, sem `Intl`. */
const DESLOCAMENTO_MS = 3 * 3_600_000;
const DIA_MS = 86_400_000;

/** O instante de um horário de Brasília numa data 'AAAA-MM-DD'. */
export function instante(data: string, horario: Horario): Instante {
  return Date.parse(`${data}T${horario}-03:00`);
}

/** 'AAAA-MM-DDTHH:MM:SS' da hora de Brasília do instante `t` (a mesma conta de `instante`, ao contrário). */
function emBrasilia(t: Instante): string {
  return new Date(t - DESLOCAMENTO_MS).toISOString().slice(0, 19);
}

/** O 'HH:MM:SS' de Brasília do instante `t`. */
export function horarioDe(t: Instante): Horario {
  return emBrasilia(t).slice(11);
}

/** O 'AAAA-MM-DD' de Brasília do instante `t`. */
export function dataDe(t: Instante): string {
  return emBrasilia(t).slice(0, 10);
}

/** Meia-noite UTC de uma data 'AAAA-MM-DD' (só para contar dias do calendário, que não têm fuso). */
const diaUtc = (data: string): number => Date.parse(`${data}T00:00:00Z`);

/** 0 = domingo ... 6 = sábado. */
export function diaDaSemana(data: string): number {
  return new Date(diaUtc(data)).getUTCDay();
}

const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** O nome do dia da semana (0 = domingo ... 6 = sábado) como as mensagens ao operador o escrevem. */
export function nomeDoDiaDaSemana(dia: number): string {
  return DIAS_DA_SEMANA[dia];
}

/** 'sábado 12/12': o dia da semana e o 'DD/MM' de uma data 'AAAA-MM-DD', como as mensagens falam de uma grade. */
export function textoDaData(data: string): string {
  return `${nomeDoDiaDaSemana(diaDaSemana(data))} ${data.slice(8, 10)}/${data.slice(5, 7)}`;
}

/** A data `dias` dias depois (ou antes, se negativo). */
export function somarDias(data: string, dias: number): string {
  return new Date(diaUtc(data) + dias * DIA_MS).toISOString().slice(0, 10);
}

/** `hoje`, se ele cai no dia da semana `dia` (0 = domingo ... 6 = sábado); senão a próxima data com esse dia. */
export function proximaDataDoDia(hoje: string, dia: number): string {
  return somarDias(hoje, (dia - diaDaSemana(hoje) + 7) % 7);
}

/** 'AAAA-MM-DD' de um dia que existe no calendário; senão, o Error do campo `caminho`. */
export function lerData(valor: unknown, caminho: string): string {
  const data = texto(valor, caminho);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  // `Date` aceita 30 de fevereiro (vira 2 de março): a ida e volta pega o dia que não existe.
  const existe =
    m !== null && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10) === data;
  if (!existe) throw erroNoCampo(caminho, `data inválida ${valorEm(valor)}; use AAAA-MM-DD, por exemplo "2026-12-12"`);
  return data;
}
