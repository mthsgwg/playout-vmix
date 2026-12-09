import { describe, expect, it, vi } from 'vitest';
import { descreverTransicao, nomeDoCaminho, novoId, pastaDoCaminho, tamanhoTexto } from './texto';

describe('texto', () => {
  it('caminhos, tamanhos, transição e id', () => {
    expect(nomeDoCaminho('D:\\P\\Missa\\ep.mp4')).toBe('ep.mp4');
    expect(pastaDoCaminho('D:\\P\\Missa\\ep.mp4')).toBe('D:\\P\\Missa');
    expect(tamanhoTexto(1_288_490_189)).toBe('1,2 GB');
    expect(tamanhoTexto(850 * 1024 * 1024)).toBe('850 MB');
    expect(descreverTransicao({ tipo: 'fade', duracaoMs: 1500 })).toBe('fade 1,5 s');
    vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) }); // sem randomUUID
    expect(novoId()).toMatch(/^[0-9a-f]{12}$/);
    vi.unstubAllGlobals();
  });

  it('caminhos com barra normal e sem pasta', () => {
    expect(nomeDoCaminho('/dados/Missa/ep.mp4')).toBe('ep.mp4');
    expect(pastaDoCaminho('/dados/Missa/ep.mp4')).toBe('/dados/Missa');
    expect(nomeDoCaminho('ep.mp4')).toBe('ep.mp4');
    expect(pastaDoCaminho('ep.mp4')).toBe('');
  });

  it('a pasta de um arquivo na raiz continua sendo a raiz', () => {
    expect(pastaDoCaminho('E:\\ep.mp4')).toBe('E:\\');
    expect(pastaDoCaminho('/ep.mp4')).toBe('/');
  });

  it('tamanhos pequenos', () => {
    expect(tamanhoTexto(0)).toBe('0 B');
    expect(tamanhoTexto(900)).toBe('900 B');
    expect(tamanhoTexto(2048)).toBe('2 KB');
    expect(tamanhoTexto(5 * 1024 * 1024 * 1024)).toBe('5,0 GB');
  });

  it('transições', () => {
    expect(descreverTransicao({ tipo: 'corte' })).toBe('corte');
    expect(descreverTransicao({ tipo: 'fade', duracaoMs: 1000 })).toBe('fade 1 s');
    expect(descreverTransicao({ tipo: 'stinger', numero: 2 })).toBe('stinger 2');
  });

  it('ids diferentes a cada chamada', () => {
    expect(novoId()).not.toBe(novoId());
  });
});
