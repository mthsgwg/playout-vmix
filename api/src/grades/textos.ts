import { Conflito, GradeDoDia, hora, Instante, Item, ProblemaEdicao } from '../motor';

/**
 * Os textos que o operador lê sobre a grade armada: os conflitos do plano (ao armar e na conferência) e os motivos de
 * uma edição recusada. Toda hora sai como `HHhMM` (`hora` do motor, em Brasília).
 */

/** O nome do item da grade; o id, se ele não está nela. */
const nomeDe = (grade: GradeDoDia, itemId: string): string =>
  grade.itens.find((item) => item.id === itemId)?.nome ?? itemId;

/** O item e o horário do primeiro fixo depois dele: o fixo que o corta. */
function itemEFixoSeguinte(grade: GradeDoDia, itemId: string): { item: Item; fixo: Instante } {
  const indice = grade.itens.findIndex((item) => item.id === itemId);
  const seguinte = grade.itens.slice(indice + 1).find((item) => item.inicio.tipo === 'fixo');
  if (indice < 0 || seguinte?.inicio.tipo !== 'fixo') {
    throw new Error(`conflito "invadeFixo" do item "${itemId}" sem um item fixo depois dele na grade`);
  }
  return { item: grade.itens[indice], fixo: seguinte.inicio.horario };
}

/** O conflito do plano nominal (`conflitos` do motor), numa linha, com os nomes da `grade` de onde ele saiu. */
export function textoDoConflito(c: Conflito, grade: GradeDoDia): string {
  switch (c.tipo) {
    case 'invadeFixo': {
      // Cortado pelo fixo: a janela do item termina no horário do fixo seguinte.
      const { item, fixo } = itemEFixoSeguinte(grade, c.itemId);
      if (item.tipo === 'gravado') {
        return `"${item.nome}" passa das ${hora(fixo)} em ${Math.ceil(c.excessoMs / 60_000)} min`;
      }
      return `live "${item.nome}": o limite ${hora(item.limite)} passa do próximo fixo (${hora(fixo)})`;
    }
    case 'pulado':
      return `"${nomeDe(grade, c.itemId)}" não cabe antes do próximo fixo e vai ser pulado`;
    case 'gravacaoIncoerente':
      return c.problema === 'iniciarSemParar'
        ? `gravação das ${hora(c.horario)}: iniciada e nunca parada`
        : `gravação das ${hora(c.horario)}: parar sem iniciar antes`;
  }
}

/**
 * Por que a edição da grade armada foi recusada (`conferirEdicao`, `EdicaoRecusada`), numa linha. O item que já começou
 * tem o nome da grade `antiga`; o que começaria no passado, o da `nova`.
 */
export function textoDoProblemaDeEdicao(p: ProblemaEdicao, antiga: GradeDoDia, nova: GradeDoDia): string {
  switch (p.tipo) {
    case 'outraData':
      return 'a grade editada é de outra data';
    case 'mudaOQueJaComecou':
      return `"${nomeDe(antiga, p.itemId)}" já começou e não pode mudar`;
    case 'comecariaNoPassado':
      return `"${nomeDe(nova, p.itemId)}" começaria às ${hora(p.inicio)}, que já passou`;
    case 'mudaGravacaoPassada':
      return `a gravação das ${hora(p.horario)} já passou e não pode mudar`;
  }
}
