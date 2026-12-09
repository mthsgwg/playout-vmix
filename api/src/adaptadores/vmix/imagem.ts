/**
 * A imagem que o detector de sinal compara: o snapshot reduzido para 480×270, em cinza, 1 byte por pixel. É a
 * resolução da calibração do spike S1 (2026-12-09): imagem congelada na origem deu 53 a 64 dB de PSNR entre
 * snapshots seguidos, imagem andando nunca passou de 36 dB.
 */
export const LARGURA_CINZA = 480;
export const ALTURA_CINZA = 270;

/** Acima disto (dB), dois snapshots seguidos são a mesma imagem: o meio da folga entre 36 e 53 dB do S1. */
export const LIMITE_IMAGEM_IGUAL_DB = 45;

/** Lê um arquivo de imagem como imagem em cinza `LARGURA_CINZA` × `ALTURA_CINZA`; rejeita com o motivo se não lê. */
export interface LeitorDeCinza {
  cinza(arquivo: string): Promise<Uint8Array>;
}

/** PSNR em dB entre duas imagens em cinza do mesmo tamanho; `Infinity` se forem idênticas. */
export function psnrDb(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) throw new Error(`imagens de tamanhos diferentes (${a.length} e ${b.length} bytes)`);
  let soma = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    soma += d * d;
  }
  if (soma === 0) return Infinity;
  const erroMedio = soma / a.length;
  return 10 * Math.log10((255 * 255) / erroMedio);
}
