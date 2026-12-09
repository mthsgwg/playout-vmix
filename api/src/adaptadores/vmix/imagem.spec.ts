import { psnrDb } from './imagem';

const cheia = (tamanho: number, valor: number): Uint8Array => new Uint8Array(tamanho).fill(valor);

describe('psnrDb', () => {
  it('imagens idênticas: infinito', () => {
    expect(psnrDb(cheia(100, 128), cheia(100, 128))).toBe(Infinity);
  });

  it('cada pixel diferente em 1: erro médio 1, 48,13 dB', () => {
    expect(psnrDb(cheia(100, 128), cheia(100, 129))).toBeCloseTo(48.13, 2);
  });

  it('cada pixel diferente em 10: erro médio 100, 28,13 dB', () => {
    expect(psnrDb(cheia(100, 0), cheia(100, 10))).toBeCloseTo(28.13, 2);
  });

  it('a diferença de um pixel só conta pela média da imagem', () => {
    const a = cheia(100, 50);
    const b = cheia(100, 50);
    b[7] = 60; // erro quadrático 100 em 1 de 100 pixels: média 1
    expect(psnrDb(a, b)).toBeCloseTo(48.13, 2);
  });

  it('tamanhos diferentes: erro', () => {
    expect(() => psnrDb(cheia(100, 0), cheia(99, 0))).toThrow('tamanhos diferentes');
  });
});
