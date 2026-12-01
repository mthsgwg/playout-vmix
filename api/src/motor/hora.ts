import { Instante } from './tipos';

const FORMATO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** '13h32': hora e minuto (zero à esquerda) em America/Sao_Paulo. */
export function hora(t: Instante): string {
  const partes = FORMATO.formatToParts(t);
  const parte = (tipo: 'hour' | 'minute'): string => partes.find((p) => p.type === tipo)?.value ?? '00';
  return `${parte('hour')}h${parte('minute')}`;
}

/** '29/11' a partir de '2026-11-29'. */
export function diaMes(data: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(data);
  if (!m) throw new Error(`data inválida: "${data}" (esperado AAAA-MM-DD)`);
  return `${m[2]}/${m[1]}`;
}
