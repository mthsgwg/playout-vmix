import { textoDaData } from '../grades/horarios';
import { hora } from '../motor';
import { ResultadoConferencia } from './conferencia';

/**
 * O resumo da conferência, como vai para o evento e para o Telegram:
 *
 *     12h00 — conferência de sábado 12/12: 2 problemas
 *     • <problema>
 *     • <problema>
 *     Observações:
 *     • <observação>
 *
 * Sem problema, `OK`; o plural segue a contagem; o bloco "Observações" só aparece se há alguma.
 */
export function textoDaConferencia(r: ResultadoConferencia): string {
  const n = r.problemas.length;
  const resumo = n === 0 ? 'OK' : n === 1 ? '1 problema' : `${n} problemas`;
  const linhas = [`${hora(r.em)} — conferência de ${textoDaData(r.data)}: ${resumo}`, ...r.problemas.map((p) => `• ${p}`)];
  if (r.observacoes.length > 0) linhas.push('Observações:', ...r.observacoes.map((o) => `• ${o}`));
  return linhas.join('\n');
}
