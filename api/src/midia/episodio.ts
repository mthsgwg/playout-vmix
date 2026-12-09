import { instante } from '../grades/horarios';
import { InfoArquivo, SistemaDeArquivos } from './arquivos';
import { LeitorDeMidia } from './leitor-de-midia';

/** De onde vem o vídeo de um item gravado: um arquivo fixo, ou o mais novo de uma pasta de programa. */
export type Origem = { tipo: 'arquivo'; caminho: string } | { tipo: 'pasta'; caminho: string };

/** O vídeo escolhido, com a duração que o ffprobe leu. */
export interface Episodio extends InfoArquivo {
  duracaoMs: number;
}

/** Comparadas sem diferença de maiúsculas. */
export const EXTENSOES_DE_VIDEO: readonly string[] = [
  '.mp4', '.mov', '.mxf', '.m4v', '.avi', '.mkv', '.ts', '.mts', '.m2ts', '.mpg', '.mpeg', '.wmv',
];

/** Um episódio com mais de 7 dias na data da grade provavelmente não é o da semana. */
const IDADE_MAXIMA_MS = 7 * 86_400_000;

/** O nome do arquivo, com a barra de qualquer sistema (o serviço roda no Windows, os testes em qualquer um). */
export const nomeDe = (caminho: string): string => caminho.slice(Math.max(caminho.lastIndexOf('/'), caminho.lastIndexOf('\\')) + 1);

/**
 * Vídeo de verdade: pela extensão, o que ainda está sendo copiado ('.part', '.tmp') já fica de fora; o resto é o que
 * o sistema deixa para trás (escondidos '.', lock do Office '~$').
 */
export function ehVideo(nome: string): boolean {
  if (nome.startsWith('.') || nome.startsWith('~$')) return false;
  const ponto = nome.lastIndexOf('.');
  return ponto > 0 && EXTENSOES_DE_VIDEO.includes(nome.slice(ponto).toLowerCase());
}

/** `a` é mais novo que `b`: `modificadoEm` maior; no empate, o de nome maior. */
export function maisNovoQue(a: InfoArquivo, b: InfoArquivo): boolean {
  return a.modificadoEm > b.modificadoEm || (a.modificadoEm === b.modificadoEm && nomeDe(a.caminho) > nomeDe(b.caminho));
}

/** O vídeo de `modificadoEm` maior da pasta; no empate, o de nome maior (`maisNovoQue`). */
export async function escolherEpisodio(arquivos: SistemaDeArquivos, pasta: string): Promise<InfoArquivo> {
  let escolhido: InfoArquivo | undefined;
  for (const arquivo of await arquivos.listar(pasta)) {
    if (!ehVideo(nomeDe(arquivo.caminho))) continue;
    if (escolhido === undefined || maisNovoQue(arquivo, escolhido)) escolhido = arquivo;
  }
  if (escolhido === undefined) throw new Error(`a pasta "${pasta}" não tem nenhum vídeo`);
  return escolhido;
}

/** O arquivo da origem (o fixo, ou o escolhido da pasta), sem ler a duração. Rejeita com o motivo de quem falhar. */
export function infoDaOrigem(origem: Origem, arquivos: SistemaDeArquivos): Promise<InfoArquivo> {
  return origem.tipo === 'arquivo' ? arquivos.info(origem.caminho) : escolherEpisodio(arquivos, origem.caminho);
}

/** O arquivo da origem com a duração lida. Rejeita com o motivo de quem falhar. */
export async function resolverOrigem(origem: Origem, arquivos: SistemaDeArquivos, midia: LeitorDeMidia): Promise<Episodio> {
  const info = await infoDaOrigem(origem, arquivos);
  return { ...info, duracaoMs: await midia.duracaoMs(info.caminho) };
}

/** Mais de 7 dias entre a modificação do arquivo e a meia-noite da data da grade. */
export function episodioAntigo(ep: InfoArquivo, data: string): boolean {
  return instante(data, '00:00:00') - ep.modificadoEm > IDADE_MAXIMA_MS;
}
