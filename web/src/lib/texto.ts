import type { Transicao } from '@/api/tipos';

/** Onde termina a pasta: a última barra, de qualquer sistema (o vMix é Windows; os testes e o ensaio, qualquer um). */
const ultimaBarra = (caminho: string): number => Math.max(caminho.lastIndexOf('\\'), caminho.lastIndexOf('/'));

/** O nome do arquivo (ou da última pasta) de um caminho com `\` ou `/`. */
export const nomeDoCaminho = (caminho: string): string => caminho.slice(ultimaBarra(caminho) + 1);

/** A pasta de cima de um caminho; sem pasta (só o nome), ''. A raiz ('E:\', '/') guarda a barra. */
export function pastaDoCaminho(caminho: string): string {
  const i = ultimaBarra(caminho);
  if (i < 0) return '';
  const pasta = caminho.slice(0, i);
  return pasta === '' || /^[A-Za-z]:$/.test(pasta) ? caminho.slice(0, i + 1) : pasta;
}

/** O tamanho de um arquivo: '1,2 GB', '850 MB', '2 KB', '900 B'. */
export function tamanhoTexto(bytes: number): string {
  const KB = 1024;
  const MB = KB * 1024;
  const GB = MB * 1024;
  if (bytes >= GB) return `${(bytes / GB).toFixed(1).replace('.', ',')} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`;
  if (bytes >= KB) return `${Math.round(bytes / KB)} KB`;
  return `${bytes} B`;
}

/** A transição em poucas palavras: 'corte', 'fade 1 s', 'fade 1,5 s', 'stinger 2'. */
export function descreverTransicao(transicao: Transicao): string {
  if (transicao.tipo === 'corte') return 'corte';
  if (transicao.tipo === 'stinger') return `stinger ${transicao.numero}`;
  return `fade ${String(transicao.duracaoMs / 1000).replace('.', ',')} s`;
}

/** Um id novo de item ou de GC: 12 caracteres hexa. `randomUUID` só existe em página segura (https ou localhost). */
export function novoId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
