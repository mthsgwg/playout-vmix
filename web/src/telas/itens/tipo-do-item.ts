import type { ItemModelo } from '@/api/tipos';

const NOMES: Record<ItemModelo['tipo'], string> = {
  gravado: 'Gravado',
  live: 'Ao vivo',
  rede: 'Rede Minas',
};

/** O tipo do item como a tela o chama: 'Gravado', 'Ao vivo' ou 'Rede Minas'. */
export const nomeDoTipo = (tipo: ItemModelo['tipo']): string => NOMES[tipo];
