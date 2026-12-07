/** Onde adaptadores e runtime escrevem o log. Mensagens em português, uma linha cada. */
export interface Registrador {
  info(msg: string): void;
  erro(msg: string): void;
}

const FORMATO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * '[AAAA-MM-DD HH:MM:SS.mmm] msg', com a hora de America/Sao_Paulo. Os milissegundos servem para medir, pelo log, o
 * atraso de um corte em relação ao horário da grade.
 */
function linha(msg: string): string {
  const agora = new Date();
  const partes = FORMATO.formatToParts(agora);
  const p = (tipo: Intl.DateTimeFormatPartTypes): string => partes.find((x) => x.type === tipo)?.value ?? '00';
  const ms = String(agora.getMilliseconds()).padStart(3, '0');
  return `[${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')}:${p('second')}.${ms}] ${msg}`;
}

export const registradorConsole: Registrador = {
  info: (msg) => console.log(linha(msg)),
  erro: (msg) => console.error(linha(msg)),
};

export const registradorMudo: Registrador = {
  info: () => undefined,
  erro: () => undefined,
};

/** Escreve no log sem nunca lançar: um log que falha (disco cheio) não pode derrubar quem só queria registrar. */
export function escreverNoLog(log: Registrador, nivel: 'info' | 'erro', msg: string): void {
  try {
    log[nivel](msg);
  } catch {
    // Não há para onde reportar a falha do próprio log.
  }
}
