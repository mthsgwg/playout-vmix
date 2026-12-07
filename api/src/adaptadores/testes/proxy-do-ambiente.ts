const VARIAVEIS = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy'];

/**
 * Tira do ambiente as variáveis de proxy durante cada teste do `describe` (a máquina de quem roda os testes pode ter
 * `HTTP_PROXY`) e devolve ao fim. `usarProxy(url)` liga um proxy só para o teste em curso.
 */
export function isolarProxyDoAmbiente(): { usarProxy(url: string): void } {
  let guardadas: Array<[string, string | undefined]> = [];

  beforeEach(() => {
    guardadas = VARIAVEIS.map((nome) => [nome, process.env[nome]]);
    for (const nome of VARIAVEIS) delete process.env[nome];
  });

  afterEach(() => {
    for (const [nome, valor] of guardadas) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
  });

  return {
    usarProxy(url: string): void {
      process.env.HTTP_PROXY = url;
      process.env.http_proxy = url;
    },
  };
}
