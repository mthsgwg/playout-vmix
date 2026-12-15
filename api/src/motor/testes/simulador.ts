import type { Motor } from '../motor';
import { Instante } from '../tipos';
import { h } from './tempo';

export interface OpcoesSimulacao {
  motor: Motor;
  /** Portas falsas cujo relógio anda junto com a simulação. */
  relogios: { agora: Instante }[];
  de: Instante;
  /** Inclusivo: o último tick é em `ate` quando `ate - de` é múltiplo de `passoMs`. */
  ate: Instante;
  passoMs: number;
  /** Roteiro de sinais SRT: `[input, presente, hora]`, com `hora` no formato de `h()`. */
  sinais: Array<[input: string, presente: boolean, hora: string]>;
  /** Roteiro dos vídeos da contingência: `[inicio, fim, em]` no formato de `h()`, entregues como os sinais. */
  videos?: Array<[inicio: string, fim: string, em: string]>;
}

/**
 * Anda de `de` a `ate` em passos de `passoMs`. Antes de cada tick, acerta o relógio das portas falsas e
 * entrega ao motor os sinais e os vídeos da contingência do roteiro com hora `<= t` ainda não entregues, com o
 * instante do roteiro (cada roteiro na ordem da hora; os sinais antes dos vídeos).
 */
export async function simular({
  motor,
  relogios,
  de,
  ate,
  passoMs,
  sinais,
  videos = [],
}: OpcoesSimulacao): Promise<void> {
  if (!(passoMs > 0)) throw new Error(`passoMs inválido: ${passoMs}`);
  const roteiro = sinais
    .map(([input, presente, hora]) => ({ input, presente, em: h(hora) }))
    .sort((a, b) => a.em - b.em);
  const roteiroDeVideos = videos
    .map(([inicio, fim, hora]) => ({ inicio: h(inicio), fim: h(fim), em: h(hora) }))
    .sort((a, b) => a.em - b.em);

  let proximo = 0;
  let proximoVideo = 0;
  for (let t = de; t <= ate; t += passoMs) {
    for (const relogio of relogios) relogio.agora = t;
    while (proximo < roteiro.length && roteiro[proximo].em <= t) {
      const { input, presente, em } = roteiro[proximo++];
      motor.observarSinal(input, presente, em);
    }
    while (proximoVideo < roteiroDeVideos.length && roteiroDeVideos[proximoVideo].em <= t) {
      const { inicio, fim, em } = roteiroDeVideos[proximoVideo++];
      motor.observarVideoDaContingencia(inicio, fim, em);
    }
    await motor.tick(t);
  }
}
