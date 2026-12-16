import type { ItemModelo, ItemPrevisto } from '@/api/tipos';
import type { CorDoSelo } from '@/componentes/ui/selo';

export interface SeloDoItem {
  cor: CorDoSelo;
  texto: string;
}

/**
 * Os selos de um item da lista, na ordem do protótipo: cada problema (o gravado sem vídeo é pulado; a live tem a
 * contingência e a reserva, e a Rede Minas não é pulada, então não dizem "será pulado"), o episódio com mais de 7 dias,
 * o conflito do plano, "gravar" e a exceção da data.
 */
export function selosDoItem(e: {
  item: ItemModelo;
  previsto?: ItemPrevisto;
  problemas: readonly string[];
  conflito: string | null;
  excecao?: 'incluido' | 'alterado';
}): SeloDoItem[] {
  const selos: SeloDoItem[] = e.problemas.map((problema) => ({
    cor: 'vermelho',
    texto: e.item.tipo === 'gravado' ? `✕ ${problema}: será pulado` : `✕ ${problema}`,
  }));
  if (e.previsto?.arquivo?.antigo) {
    selos.push({ cor: 'ambar', texto: '⚠ episódio com mais de 7 dias: pode ser repetido' });
  }
  if (e.conflito !== null) selos.push({ cor: 'ambar', texto: `⚠ ${e.conflito}` });
  if (e.item.gravar) selos.push({ cor: 'vermelho', texto: '● gravar' });
  if (e.excecao !== undefined) {
    selos.push({ cor: 'laranja', texto: e.excecao === 'incluido' ? 'incluído só nesta data' : 'alterado só nesta data' });
  }
  return selos;
}
