import { segredosDoAmbiente } from './segredos-do-ambiente';

describe('segredosDoAmbiente', () => {
  it('sem proxy, nada a esconder', () => {
    expect(segredosDoAmbiente({})).toEqual([]);
    expect(segredosDoAmbiente({ HTTPS_PROXY: '', https_proxy: '   ' })).toEqual([]);
  });

  it('esconde o HTTPS_PROXY e o https_proxy, os dois (não um ou outro)', () => {
    expect(
      segredosDoAmbiente({ HTTPS_PROXY: 'http://proxy-a.local:3128', https_proxy: 'http://proxy-b.local:3128' }),
    ).toEqual(['http://proxy-a.local:3128', 'http://proxy-b.local:3128']);
  });

  it('um só dos dois definido (ou o outro em branco) esconde o que há', () => {
    expect(segredosDoAmbiente({ https_proxy: 'http://proxy.local:3128' })).toEqual(['http://proxy.local:3128']);
    expect(segredosDoAmbiente({ HTTPS_PROXY: 'http://proxy.local:3128', https_proxy: '' })).toEqual([
      'http://proxy.local:3128',
    ]);
  });

  it('o mesmo valor nos dois entra uma vez só', () => {
    expect(segredosDoAmbiente({ HTTPS_PROXY: 'http://proxy.local:3128', https_proxy: 'http://proxy.local:3128' })).toEqual([
      'http://proxy.local:3128',
    ]);
  });

  it('o proxy com usuário e senha: a URL inteira e a senha sozinha, decodificada', () => {
    const segredos = segredosDoAmbiente({ HTTPS_PROXY: 'http://matheus:p%40ss%3Aw0rd@proxy.local:3128' });

    expect(segredos).toContain('http://matheus:p%40ss%3Aw0rd@proxy.local:3128');
    expect(segredos).toContain('p@ss:w0rd'); // como um cliente HTTP a manda no `Proxy-Authorization`
  });

  it('a senha de cada variável entra, e a senha sem caracteres especiais não se repete', () => {
    const segredos = segredosDoAmbiente({
      HTTPS_PROXY: 'http://a:senha1@proxy-a.local:3128',
      https_proxy: 'http://b:senha2@proxy-b.local:3128',
    });

    expect(segredos).toEqual([
      'http://a:senha1@proxy-a.local:3128',
      'senha1',
      'http://b:senha2@proxy-b.local:3128',
      'senha2',
    ]);
  });

  it('o proxy sem senha (só usuário, ou nenhuma) não acrescenta nada além da URL', () => {
    expect(segredosDoAmbiente({ HTTPS_PROXY: 'http://so-usuario@proxy.local:3128' })).toEqual([
      'http://so-usuario@proxy.local:3128',
    ]);
  });

  it('um valor que não é uma URL, ou com `%` torto, não lança: a URL inteira ainda é escondida', () => {
    expect(() => segredosDoAmbiente({ HTTPS_PROXY: 'isto não é uma url', https_proxy: '://' })).not.toThrow();
    expect(segredosDoAmbiente({ HTTPS_PROXY: 'isto não é uma url', https_proxy: '://' })).toEqual([
      'isto não é uma url',
      '://',
    ]);

    // A senha com `%` malformado não decodifica: fica a forma como veio na URL.
    const torto = 'http://u:100%@proxy.local:3128';
    expect(() => segredosDoAmbiente({ HTTPS_PROXY: torto })).not.toThrow();
    expect(segredosDoAmbiente({ HTTPS_PROXY: torto })).toEqual([torto, '100%']);
  });

  it('tira os espaços em volta do valor', () => {
    expect(segredosDoAmbiente({ HTTPS_PROXY: '  http://proxy.local:3128  ' })).toEqual(['http://proxy.local:3128']);
  });
});
