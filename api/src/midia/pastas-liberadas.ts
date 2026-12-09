import { posix, win32 } from 'node:path';

type Estilo = typeof posix | typeof win32;

/** Uma raiz como 'D:\Programas', 'D:/Programas' ou '\\servidor\pasta' é de Windows. */
const RAIZ_DE_WINDOWS = /^([A-Za-z]:[\\/]|\\\\)/;

/** O estilo dos caminhos de todas as raízes: o do Windows se alguma raiz é de Windows (o serviço roda lá), senão o posix (os testes). */
const estiloDas = (raizes: readonly string[]): Estilo => (raizes.some((r) => RAIZ_DE_WINDOWS.test(r)) ? win32 : posix);

/**
 * O caminho absoluto, sem `..`, sem barra repetida e sem barra no fim (a não ser a da própria raiz do disco, 'D:\'), ou
 * `null` se é relativo ou tem um byte nulo (o sistema de arquivos recusaria com um erro que a tela não entenderia).
 */
function normalizar(estilo: Estilo, caminho: string): string | null {
  if (caminho.includes('\0') || !estilo.isAbsolute(caminho)) return null;
  const limpo = estilo.normalize(caminho);
  const raiz = estilo.parse(limpo).root;
  let fim = limpo.length;
  while (fim > raiz.length && (limpo[fim - 1] === '/' || limpo[fim - 1] === estilo.sep)) fim--;
  return limpo.slice(0, fim);
}

/** Como o sistema compara caminhos: o Windows não diferencia maiúsculas. */
const chaveDe = (estilo: Estilo, caminho: string): string => (estilo === win32 ? caminho.toLowerCase() : caminho);

/** `caminho` é `raiz` ou está dentro dela (os dois já normalizados e na mesma chave). */
function estaDentro(estilo: Estilo, caminho: string, raiz: string): boolean {
  if (caminho === raiz) return true;
  return caminho.startsWith(raiz.endsWith(estilo.sep) ? raiz : raiz + estilo.sep);
}

/**
 * O caminho normalizado (sem `..`, sem barra repetida nem no fim, com as barras do estilo das raízes) se ele é uma das
 * `raizes` ou está dentro de uma; senão `null`. É a barreira da rota de arquivos: o que `null` recusa, a tela não lê.
 *
 * O estilo vem das raízes: se alguma é de Windows (letra de disco ou '\\servidor'), vale o `path.win32`, que não
 * diferencia maiúsculas e aceita '/' e '\'; senão vale o `path.posix`. Caminho relativo nunca fica dentro.
 */
export function pastaLiberada(caminho: string, raizes: readonly string[]): string | null {
  const estilo = estiloDas(raizes);
  const normalizado = normalizar(estilo, caminho);
  if (normalizado === null) return null;
  const chave = chaveDe(estilo, normalizado);
  const dentro = raizes.some((r) => {
    const raiz = normalizar(estilo, r);
    return raiz !== null && estaDentro(estilo, chave, chaveDe(estilo, raiz));
  });
  return dentro ? normalizado : null;
}

/** A pasta de cima de `pasta`, se ela ainda está numa raiz; `null` se `pasta` é uma raiz (ou está fora de todas). */
export function acimaDe(pasta: string, raizes: readonly string[]): string | null {
  const estilo = estiloDas(raizes);
  const atual = pastaLiberada(pasta, raizes);
  if (atual === null) return null;
  const chave = chaveDe(estilo, atual);
  const ehRaiz = raizes.some((r) => {
    const raiz = normalizar(estilo, r);
    return raiz !== null && chaveDe(estilo, raiz) === chave;
  });
  return ehRaiz ? null : pastaLiberada(estilo.dirname(atual), raizes);
}
