/**
 * Datas e horários da tela. Tudo é horário de Brasília, −03:00 o ano todo (sem horário de verão), como na API: a conta é
 * uma soma fixa, sem `Intl` nem o fuso de quem olha. Datas são `AAAA-MM-DD`; horários, `HH:MM:SS`; instantes, ms desde
 * a época.
 */

const DESLOCAMENTO_MS = 3 * 3_600_000;

export const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const p2 = (n: number): string => String(n).padStart(2, '0');

/** O instante lido como se o relógio de Brasília fosse o UTC: `getUTC*` devolve a data e a hora de lá. */
const emBrasilia = (t: number): Date => new Date(t - DESLOCAMENTO_MS);

/** 'HH:MM'. */
export const horaDe = (t: number): string => horaSegDe(t).slice(0, 5);

/** 'HHhMM', como nos textos da API (o `hora()` do motor, `api/src/motor/hora.ts`): '16h00'. */
export const hora = (t: number): string => horaDe(t).replace(':', 'h');

/** 'HH:MM:SS'. */
export function horaSegDe(t: number): string {
  const d = emBrasilia(t);
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}

/** 'AAAA-MM-DD'. */
export const dataDe = (t: number): string => emBrasilia(t).toISOString().slice(0, 10);

/** O instante em que o relógio de Brasília marca `horario` (`HH:MM:SS`) em `data`. */
export const instante = (data: string, horario: string): number => Date.parse(`${data}T${horario}-03:00`);

/** O tempo que falta, como no protótipo: 'HH:MM:SS' a partir de uma hora, senão 'MM:SS'; nunca negativo. */
export function restante(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${p2(h)}:${p2(m)}:${p2(s % 60)}` : `${p2(m)}:${p2(s % 60)}`;
}

/** A duração por extenso, como no protótipo: '1h05', '30 min', '45 s'. */
export function duracaoTexto(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s >= 3600) return `${Math.floor(s / 3600)}h${p2(Math.floor((s % 3600) / 60))}`;
  // 59 min e 40 s arredondam para 60: ficam em 59, e não viram "60 min".
  if (s >= 60) return `${Math.min(59, Math.round(s / 60))} min`;
  return `${s} s`;
}

/** 'DD/MM/AAAA'. */
export const dataBr = (data: string): string => data.split('-').reverse().join('/');

/** 'DD/MM'. */
export const dataCurta = (data: string): string => dataBr(data).slice(0, 5);

/** 0 (domingo) a 6 (sábado). */
export const diaDaSemana = (data: string): number => new Date(`${data}T12:00:00Z`).getUTCDay();

/** A data `n` dias depois (ou antes, se `n` é negativo). */
export function somarDias(data: string, n: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 'DD/MM HH:MM'. */
export const quando = (t: number): string => `${dataCurta(dataDe(t))} ${horaDe(t)}`;

/** 'H:MM', 'HH:MM' ou 'HH:MM:SS' digitado pelo operador, como 'HH:MM:SS'; `null` se não é um horário do dia. */
export function lerHorario(texto: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(texto.trim());
  if (m === null) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const seg = Number(m[3] ?? 0);
  if (h > 23 || min > 59 || seg > 59) return null;
  return `${p2(h)}:${p2(min)}:${p2(seg)}`;
}

/** Uma duração em 'HH:MM:SS' (as horas podem passar de 23). */
export function msParaHms(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${p2(Math.floor(s / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}`;
}

/** 'HH:MM:SS' (horas de 1 a 3 dígitos) em ms; `null` se não é uma duração assim. */
export function hmsParaMs(texto: string): number | null {
  const m = /^(\d{1,3}):(\d{2}):(\d{2})$/.exec(texto.trim());
  if (m === null) return null;
  const min = Number(m[2]);
  const seg = Number(m[3]);
  if (min > 59 || seg > 59) return null;
  return ((Number(m[1]) * 60 + min) * 60 + seg) * 1000;
}
