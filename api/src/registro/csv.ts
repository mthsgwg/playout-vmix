/** O Excel em português só abre o UTF-8 com acento direito se o arquivo começar por esta marca. */
const BOM = '﻿';

/** Campo com `;`, `"` ou quebra de linha vai entre aspas, e cada aspa dentro dele vira duas. */
function campo(valor: string): string {
  return /[;"\r\n]/.test(valor) ? `"${valor.replaceAll('"', '""')}"` : valor;
}

/**
 * As linhas como um CSV que o Excel em português abre: BOM no começo, `;` entre os campos e CRLF no fim de cada
 * linha, a última também.
 */
export function paraCsv(linhas: string[][]): string {
  return BOM + linhas.map((linha) => `${linha.map(campo).join(';')}\r\n`).join('');
}
