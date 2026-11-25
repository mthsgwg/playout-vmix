import { Instante } from '../tipos';

export const DIA_PADRAO = '2026-11-29';

const PADRAO_HORA = /^(?:(\d{4}-\d{2}-\d{2}) )?(\d{2}:\d{2}(?::\d{2})?)$/;
const DESLOCAMENTO_MS = 3 * 3_600_000; // −03:00, sem horário de verão

/** 'HH:MM', 'HH:MM:SS' ou 'AAAA-MM-DD HH:MM[:SS]' (sem data = DIA_PADRAO), sempre em −03:00. */
export function h(hora: string): Instante {
  const m = PADRAO_HORA.exec(hora);
  if (!m) throw new Error(`hora inválida: "${hora}"`);
  const dia = m[1] ?? DIA_PADRAO;
  const hhmmss = m[2].length === 5 ? `${m[2]}:00` : m[2];
  const t = Date.parse(`${dia}T${hhmmss}-03:00`);
  if (Number.isNaN(t)) throw new Error(`hora inválida: "${hora}"`);
  return t;
}

/** 'HH:MM:SS' em −03:00; '…' para ±Infinity; 'NaN' para NaN (erro visível). */
export function hms(t: Instante): string {
  if (Number.isNaN(t)) return 'NaN';
  if (!Number.isFinite(t)) return '…';
  return new Date(t - DESLOCAMENTO_MS).toISOString().slice(11, 19);
}
