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
}

/**
 * Anda de `de` a `ate` em passos de `passoMs`. Antes de cada tick, acerta o relógio das portas falsas e
 * entrega ao motor os sinais do roteiro com hora `<= t` ainda não entregues, com o instante do roteiro.
 */
export async function simular({ motor, relogios, de, ate, passoMs, sinais }: OpcoesSimulacao): Promise<void> {
  if (!(passoMs > 0)) throw new Error(`passoMs inválido: ${passoMs}`);
  const roteiro = sinais
    .map(([input, presente, hora]) => ({ input, presente, em: h(hora) }))
    .sort((a, b) => a.em - b.em);

  let proximo = 0;
  for (let t = de; t <= ate; t += passoMs) {
    for (const relogio of relogios) relogio.agora = t;
    while (proximo < roteiro.length && roteiro[proximo].em <= t) {
      const { input, presente, em } = roteiro[proximo++];
      motor.observarSinal(input, presente, em);
    }
    await motor.tick(t);
  }
}
