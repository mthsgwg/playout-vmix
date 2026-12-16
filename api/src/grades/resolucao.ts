import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { procurar } from '../adaptadores/vmix/inputs';
import { SistemaDeArquivos } from '../midia/arquivos';
import { Episodio, Origem, resolverOrigem } from '../midia/episodio';
import { LeitorDeMidia } from '../midia/leitor-de-midia';
import { Congelado, ItemDia, ItemModelo } from './tipos';

/** De onde o armar tira o que congela: o disco, o ffprobe e o estado do vMix (lido uma vez, só se a grade tem live). */
export interface ContextoDeResolucao {
  arquivos: SistemaDeArquivos;
  midia: LeitorDeMidia;
  estado: EstadoVmix | null;
}

/**
 * O que o item leva para a grade armada: o gravado, o episódio da origem com a duração do ffprobe; a live, a key do
 * input no vMix e a reserva (se tem), também com a duração; a Rede Minas, nada (não lê o disco nem o vMix). Só a live
 * usa o `estado`. Rejeita com o motivo, numa linha, do primeiro problema (arquivo que não existe ou não abre, pasta sem
 * vídeo, input que não está no vMix).
 */
export async function congelar(item: ItemModelo, ctx: ContextoDeResolucao): Promise<Congelado> {
  const episodio = (origem: Origem): Promise<Episodio> => resolverOrigem(origem, ctx.arquivos, ctx.midia);
  if (item.tipo === 'gravado') return { tipo: 'gravado', arquivo: await episodio(item.origem) };
  if (item.tipo === 'rede') return { tipo: 'rede' };

  if (ctx.estado === null) throw new Error('o estado do vMix não foi lido, e a live precisa dele para achar o input');
  // `procurar`, e não `resolverInput`: o motivo vai numa linha da resposta, sem a tabela de inputs do ensaio (a tela
  // tem a lista em GET /api/vmix/inputs).
  const achado = procurar(ctx.estado, item.input);
  if ('problema' in achado) throw new Error(achado.problema);
  return { tipo: 'live', inputKey: achado.key, reserva: item.reserva === null ? null : await episodio(item.reserva) };
}

/** Se alguma origem do item é uma pasta: a do gravado, ou a reserva da live. A Rede Minas não tem origem. */
export function vemDePasta(item: ItemModelo): boolean {
  switch (item.tipo) {
    case 'gravado':
      return item.origem.tipo === 'pasta';
    case 'live':
      return item.reserva?.tipo === 'pasta';
    case 'rede':
      return false;
  }
}

/**
 * O congelado do item armado com o episódio de cada origem `pasta` escolhido de novo (o mais novo de agora); o resto
 * fica como foi congelado: o arquivo fixo, a key do input da live (sem ler o vMix), a Rede Minas inteira.
 */
export async function reescolherPastas(item: ItemDia, ctx: ContextoDeResolucao): Promise<Congelado> {
  const { congelado } = item;
  if (congelado === null) throw new Error('o item não está congelado (a grade precisa estar armada)');
  const episodio = (origem: Origem): Promise<Episodio> => resolverOrigem(origem, ctx.arquivos, ctx.midia);
  if (item.tipo === 'gravado') {
    return item.origem.tipo === 'pasta' ? { tipo: 'gravado', arquivo: await episodio(item.origem) } : congelado;
  }
  if (item.tipo === 'rede') return congelado;
  if (congelado.tipo !== 'live' || item.reserva?.tipo !== 'pasta') return congelado;
  return { tipo: 'live', inputKey: congelado.inputKey, reserva: await episodio(item.reserva) };
}
