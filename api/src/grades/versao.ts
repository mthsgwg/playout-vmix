import { nomeDoDiaDaSemana, textoDaData } from './horarios';

/**
 * A versão de uma grade ou de um modelo é o `atualizadoEm` da linha. A tela manda de volta a que leu, e o PUT só grava
 * se ela ainda é a da linha: a mudança de outra pessoa nunca é desfeita em silêncio. Para isso a versão nunca se repete
 * na mesma linha: a próxima é a hora de agora, ou a anterior mais 1 se o relógio não andou (ou voltou). Toda gravação
 * de `atualizadoEm` passa por aqui.
 */
export function proximaVersao(anterior: number | null, agora: number): number {
  return anterior === null ? agora : Math.max(agora, anterior + 1);
}

/** O 409 do PUT da grade com uma versão que já não é a dela. */
export const gradeMudou = (data: string): string =>
  `outra pessoa mudou a grade de ${textoDaData(data)}; recarregue a tela e refaça a mudança`;

/** O 409 do PUT do modelo com uma versão que já não é a dele. */
export const modeloMudou = (dia: number): string =>
  `outra pessoa mudou o modelo de ${nomeDoDiaDaSemana(dia)}; recarregue a tela e refaça a mudança`;
