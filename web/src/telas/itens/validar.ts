import { hmsParaMs, lerHorario } from '@/lib/tempo';
import { lerCorte, segundosParaMs, type ItemFormulario } from './formulario';

/**
 * O primeiro problema de preenchimento do item, no texto que o diálogo mostra; `null` se dá para mandar à API. Só olha
 * os campos do tipo escolhido (o que ficou da live num gravado, ou o contrário, não conta; a Rede Minas só tem nome,
 * início e transição). O que depende dos outros itens (ordem dos fixos, ids) é a API que confere.
 */
export function validarItem(f: ItemFormulario): string | null {
  if (!f.nome.trim()) return 'Dê um nome ao item.';
  const inicio = f.inicio === 'fixo' ? lerHorario(f.horario) : null;
  if (f.inicio === 'fixo' && inicio === null) return 'Horário de início inválido (use HH:MM ou HH:MM:SS).';
  if (f.tipo === 'gravado') {
    if (!f.origem.caminho.trim()) return f.origem.tipo === 'pasta' ? 'Escolha a pasta do programa.' : 'Escolha o arquivo.';
    if (lerCorte(f.pularInicio) === null || lerCorte(f.cortarFim) === null) {
      return 'Corte inválido (use mm:ss ou hh:mm:ss).';
    }
  }
  if (f.tipo === 'live') {
    if (!f.input.trim()) return 'Escolha a entrada do vMix.';
    const limite = lerHorario(f.limite);
    if (limite === null) return 'A live precisa de horário limite (HH:MM).';
    // 'HH:MM:SS' tem sempre o mesmo tamanho: a ordem do texto é a do horário.
    if (inicio !== null && limite <= inicio) return 'O limite precisa ser depois do início.';
    if (f.reserva !== null && !f.reserva.caminho.trim()) return 'Escolha a reserva, ou marque "sem reserva".';
  }
  if (f.transicao === 'fade' && segundosParaMs(f.fade) === null) return 'Duração do fade inválida.';
  // A Rede Minas não tem GC (o diálogo não os mostra, e os que ficaram no form não vão para a API).
  for (const gc of f.tipo === 'rede' ? [] : f.gcs) {
    if (!gc.gcPadraoId) return 'Escolha o GC.';
    if (hmsParaMs(gc.deslocamento) === null) return 'Deslocamento do GC inválido (HH:MM:SS).';
    if (segundosParaMs(gc.duracao) === null) return 'Duração do GC inválida.';
  }
  return null;
}
