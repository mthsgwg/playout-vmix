import { Desfecho, GradeDoDia, Instante, Linha } from './tipos';

export interface LinhaRegistro {
  itemId: string;
  nome: string;
  previstoInicio: Instante;
  previstoFim: Instante;
  realInicio: Instante;
  realFim: Instante;
  desfecho: Desfecho;
}

/**
 * O que já foi ao ar: uma linha por item cuja janela na `linha` (o que aconteceu) terminou até `agora`
 * (`fim <= agora`), na ordem da grade. Real e desfecho vêm da `linha`; previsto, da janela do mesmo item no
 * `nominal` (`planoNominal`). As duas linhas têm uma janela por item, na ordem da grade, então o par é feito
 * pelo índice (ids não são necessariamente únicos).
 */
export function registro(grade: GradeDoDia, linha: Linha, nominal: Linha, agora: Instante): LinhaRegistro[] {
  const linhas: LinhaRegistro[] = [];
  for (let i = 0; i < grade.itens.length; i++) {
    const item = grade.itens[i];
    const real = linha.janelas[i];
    const previsto = nominal.janelas[i];
    if (real.fim > agora) continue;
    linhas.push({
      itemId: item.id,
      nome: item.nome,
      previstoInicio: previsto.inicio,
      previstoFim: previsto.fim,
      realInicio: real.inicio,
      realFim: real.fim,
      desfecho: real.desfecho,
    });
  }
  return linhas;
}
