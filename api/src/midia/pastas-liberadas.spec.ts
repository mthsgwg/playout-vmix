import { acimaDe, pastaLiberada } from './pastas-liberadas';

const W = ['D:\\Programas', 'E:\\Institucionais'];

describe('pastaLiberada', () => {
  it.each([
    ['D:\\Programas', 'D:\\Programas'],
    ['D:\\Programas\\Missa\\', 'D:\\Programas\\Missa'],
    ['d:/programas/missa', 'd:\\programas\\missa'],
    ['D:\\Programas\\Missa\\..\\Novela', 'D:\\Programas\\Novela'],
    ['D:\\Programas\\\\Missa', 'D:\\Programas\\Missa'],
    ['E:\\Institucionais\\2026\\abertura.mp4', 'E:\\Institucionais\\2026\\abertura.mp4'],
  ])('%j fica dentro', (caminho, esperado) => {
    expect(pastaLiberada(caminho, W)).toBe(esperado);
  });

  it.each([
    'D:\\Programas\\..\\Windows',
    'd:/programas/../..',
    'D:\\Programas2',
    'D:\\',
    'Programas\\Missa',
    '\\\\servidor\\Programas',
    'C:\\Programas',
    '',
    'D:\\Programas\\Missa\0',
  ])('%j fica fora', (caminho) => {
    expect(pastaLiberada(caminho, W)).toBeNull();
  });

  it('posix diferencia maiúsculas', () => {
    expect(pastaLiberada('/midia/Programas/x', ['/midia/programas'])).toBeNull();
    expect(pastaLiberada('/midia/programas/../programas/x', ['/midia/programas'])).toBe('/midia/programas/x');
  });

  it('posix: sem barra no fim, e a raiz com barra no fim vale igual', () => {
    expect(pastaLiberada('/midia/programas/x/', ['/midia/programas/'])).toBe('/midia/programas/x');
    expect(pastaLiberada('/midia/programas', ['/midia/programas/'])).toBe('/midia/programas');
    expect(pastaLiberada('/midia/programas-2', ['/midia/programas'])).toBeNull();
  });

  it('caminho de rede como raiz: o estilo é o do Windows', () => {
    const rede = ['\\\\servidor\\midia\\Programas'];
    expect(pastaLiberada('\\\\SERVIDOR\\midia\\programas\\Missa', rede)).toBe('\\\\SERVIDOR\\midia\\programas\\Missa');
    expect(pastaLiberada('\\\\servidor\\midia\\Outra', rede)).toBeNull();
  });

  it('raiz que é o disco inteiro: tudo do disco fica dentro', () => {
    expect(pastaLiberada('D:\\Qualquer\\coisa', ['D:\\'])).toBe('D:\\Qualquer\\coisa');
    expect(pastaLiberada('D:\\', ['D:\\'])).toBe('D:\\');
    expect(pastaLiberada('E:\\x', ['D:\\'])).toBeNull();
  });

  it('sem raízes, nada fica dentro', () => {
    expect(pastaLiberada('D:\\Programas', [])).toBeNull();
  });
});

describe('acimaDe', () => {
  it('a pasta de cima, se ainda está numa raiz', () => {
    expect(acimaDe('D:\\Programas\\Missa', W)).toBe('D:\\Programas');
    expect(acimaDe('D:\\Programas\\Missa\\2026\\', W)).toBe('D:\\Programas\\Missa');
    expect(acimaDe('/midia/programas/missa', ['/midia/programas'])).toBe('/midia/programas');
  });

  it('uma raiz não tem pasta de cima', () => {
    expect(acimaDe('D:\\Programas', W)).toBeNull();
    expect(acimaDe('d:/programas/', W)).toBeNull();
  });

  it('pasta fora das raízes também não tem', () => {
    expect(acimaDe('D:\\Windows', W)).toBeNull();
  });

  it('uma raiz dentro de outra raiz continua sendo raiz', () => {
    expect(acimaDe('D:\\Programas\\Missa', ['D:\\Programas', 'D:\\Programas\\Missa'])).toBeNull();
  });
});
