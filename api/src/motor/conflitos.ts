import { linhaDoTempo } from './linha-do-tempo';
import { Fato, GradeDoDia, Instante, Item, JanelaItem, Linha, Tempos } from './tipos';

export type Conflito =
  | { tipo: 'invadeFixo'; itemId: string; excessoMs: number }
  | { tipo: 'pulado'; itemId: string };

/** Linha do tempo supondo sinal presente o tempo todo em todos os inputs SRT da grade. */
export function planoNominal(grade: GradeDoDia, tempos: Tempos): Linha {
  const inputs = new Set<string>();
  for (const item of grade.itens) {
    if (item.tipo === 'live') inputs.add(item.inputSrt);
  }
  // Um único fato por input: com `em` infinito, o desempate por ordem de `em` não se aplica.
  const fatos: Fato[] = [...inputs].map((input) => ({ tipo: 'sinal', input, presente: true, em: -Infinity }));
  return linhaDoTempo(grade, fatos, tempos);
}

/** Onde o item terminaria se nada o cortasse: fim do arquivo (gravado) ou horário limite (live). */
function fimNatural(item: Item, janela: JanelaItem): Instante {
  return item.tipo === 'gravado' ? janela.inicio + item.arquivo.duracaoMs : item.limite;
}

/** Conflitos de montagem no plano nominal, na ordem da grade. */
export function conflitos(grade: GradeDoDia, tempos: Tempos): Conflito[] {
  const { janelas } = planoNominal(grade, tempos);
  const achados: Conflito[] = [];

  // `linhaDoTempo` devolve uma janela por item, na ordem da grade.
  grade.itens.forEach((item, indice) => {
    const janela = janelas[indice];
    if (janela.desfecho === 'cortadoPorFixo') {
      achados.push({ tipo: 'invadeFixo', itemId: item.id, excessoMs: fimNatural(item, janela) - janela.fim });
    } else if (janela.desfecho === 'pulado') {
      achados.push({ tipo: 'pulado', itemId: item.id });
    }
  });

  return achados;
}
