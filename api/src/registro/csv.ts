/** O Excel em português só abre o UTF-8 com acento direito se o arquivo começar por esta marca. */
const BOM = '﻿';

/** O Excel faz conta com o que começa por um destes: `=`, `+`, `-`, `@`, tab e CR. */
const COMECO_DE_FORMULA = /^[=+\-@\t\r]/;

/**
 * Campo com `;`, `"` ou quebra de linha vai entre aspas, e cada aspa dentro dele vira duas. O que o Excel leria como
 * fórmula ganha um `'` na frente, antes disso: o nome de um item ou de um GC vem de quem escreve a grade.
 */
function campo(valor: string): string {
  const seguro = COMECO_DE_FORMULA.test(valor) ? `'${valor}` : valor;
  return /[;"\r\n]/.test(seguro) ? `"${seguro.replaceAll('"', '""')}"` : seguro;
}

/**
 * As linhas como um CSV que o Excel em português abre: BOM no começo, `;` entre os campos e CRLF no fim de cada
 * linha, a última também.
 */
export function paraCsv(linhas: string[][]): string {
  return BOM + linhas.map((linha) => `${linha.map(campo).join(';')}\r\n`).join('');
}
