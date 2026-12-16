import { AcaoGc, AcaoGravacao, GradeDoDia, Instante, Item, JanelaItem, Linha, Segmento, Tempos } from './tipos';

export interface Carga {
  chave: string;
  caminho: string;
}

export interface EstadoDesejado {
  segmento: Segmento;
  gcs: string[];
  /**
   * Gravação pedida: o id do item com `gravar` cuja janela contém `agora`; senão `'solta'` quando as ações
   * soltas mandam gravar; senão `null`. Id diferente = outra gravação (cada item grava a sua).
   */
  gravacaoId: string | null;
  /** `gravacaoId !== null`. */
  gravando: boolean;
  preCarregar: Carga[];
  /**
   * Inputs SRT sem sinal agora (último sinal observado ausente). O executor nunca corta para uma live cujo input
   * está aqui: a linha ainda pede a live nos 15 s de imagem parada depois de uma queda, e esse tempo só vale para
   * a live que já está no ar (§6.5).
   */
  inputsSemSinal: ReadonlySet<string>;
}

export function chaveCarga(itemId: string, alvo: 'item' | 'reserva'): string {
  return `${itemId}:${alvo}`;
}

/** O segmento que contém `agora` (`inicio <= agora < fim`); a linha cobre todo instante finito. */
function segmentoEm(linha: Linha, agora: Instante): Segmento {
  const segmento = linha.segmentos.find((s) => s.inicio <= agora && agora < s.fim);
  if (!segmento) throw new Error(`nenhum segmento cobre o instante ${agora}`);
  return segmento;
}

/** Arquivos que devem estar carregados: gravado/reserva de `inicio − preCarregarMs` até o fim do segmento. */
function cargasEm(linha: Linha, agora: Instante, tempos: Tempos): Carga[] {
  const cargas = new Map<string, Carga>();
  for (const { inicio, fim, fonte } of linha.segmentos) {
    if (fonte.tipo !== 'gravado' && fonte.tipo !== 'reserva') continue;
    if (!(inicio - tempos.preCarregarMs <= agora && agora < fim)) continue;
    const chave = chaveCarga(fonte.itemId, fonte.tipo === 'gravado' ? 'item' : 'reserva');
    if (!cargas.has(chave)) cargas.set(chave, { chave, caminho: fonte.caminho });
  }
  return [...cargas.values()];
}

/**
 * Fim do conteúdo próprio do item: fim do arquivo (gravado, contado da entrada real) ou horário limite (live). O item
 * Rede Minas não tem GCs (nada mede a partir do fim dele); o `inicioNoAr` só completa o `switch`.
 */
function fimReferencia(item: Item, inicioNoAr: Instante): Instante {
  switch (item.tipo) {
    case 'gravado':
      return inicioNoAr + item.arquivo.duracaoMs;
    case 'live':
      return item.limite;
    case 'rede':
      return inicioNoAr;
  }
}

/**
 * Onde a ação de GC começa a valer, antes de recortar pela janela: pelo início, `inicioNoAr + deslocamento` (a entrada
 * real do item); pelo fim, `fimReferencia − deslocamento`. É a regra de `gcsEm` e do registro de GCs.
 */
export function baseDoGc(item: Item, gc: AcaoGc, inicioNoAr: Instante): Instante {
  return gc.referencia === 'inicio'
    ? inicioNoAr + gc.deslocamentoMs
    : fimReferencia(item, inicioNoAr) - gc.deslocamentoMs;
}

/**
 * Os GCs que o plano põe no ar em `agora`, cada um com o fim da ação que o põe lá. Cada ação vale em
 * `[base, base + duracaoMs)` recortado pela janela do item, e só enquanto a fonte própria do item (gravado ou live, não
 * reserva nem contingência) está no ar. Com duas ações do mesmo GC valendo em `agora`, o fim é o da que termina depois.
 */
export function fimDosGcsEm(grade: GradeDoDia, linha: Linha, agora: Instante): Map<string, Instante> {
  const fins = new Map<string, Instante>();
  const fonte = segmentoEm(linha, agora).fonte;
  if (fonte.tipo !== 'gravado' && fonte.tipo !== 'live') return fins;

  // `linhaDoTempo` devolve uma janela por item, na ordem da grade (ids não são necessariamente únicos).
  grade.itens.forEach((item, indice) => {
    const janela: JanelaItem = linha.janelas[indice];
    if (item.id !== fonte.itemId || janela.inicioNoAr === null) return;

    for (const gc of item.gcs) {
      const base = baseDoGc(item, gc, janela.inicioNoAr);
      const de = Math.max(base, janela.inicio);
      const ate = Math.min(base + gc.duracaoMs, janela.fim);
      if (de <= agora && agora < ate) fins.set(gc.gcPadraoId, Math.max(ate, fins.get(gc.gcPadraoId) ?? ate));
    }
  });
  return fins;
}

/** GCs no ar em `agora` (os de `fimDosGcsEm`), em ordem. */
function gcsEm(grade: GradeDoDia, linha: Linha, agora: Instante): string[] {
  return [...fimDosGcsEm(grade, linha, agora).keys()].sort();
}

/** A última ação de gravação com `horario <= agora` (em empate de horário, a posterior na lista). */
function ultimaAcao(acoes: readonly AcaoGravacao[], agora: Instante): AcaoGravacao | null {
  let ultima: AcaoGravacao | null = null;
  for (const acao of acoes) {
    if (acao.horario <= agora && (ultima === null || acao.horario >= ultima.horario)) ultima = acao;
  }
  return ultima;
}

function gravacaoEm(grade: GradeDoDia, linha: Linha, agora: Instante): string | null {
  const itemGravando = grade.itens.find((item, indice) => {
    const janela = linha.janelas[indice];
    return item.gravar && janela.inicio <= agora && agora < janela.fim;
  });
  if (itemGravando) return itemGravando.id;
  return ultimaAcao(grade.acoesGravacao, agora)?.comando === 'iniciar' ? 'solta' : null;
}

/**
 * O que deve estar no ar, gravando e carregado em `agora`, dada a linha do tempo já projetada. `inputsSemSinal`
 * (quem chama sabe o último sinal de cada input) vai para o executor como está.
 */
export function estadoDesejado(
  grade: GradeDoDia,
  linha: Linha,
  agora: Instante,
  tempos: Tempos,
  inputsSemSinal: ReadonlySet<string> = new Set(),
): EstadoDesejado {
  const segmento = segmentoEm(linha, agora);
  const gravacaoId = gravacaoEm(grade, linha, agora);
  return {
    segmento,
    gcs: gcsEm(grade, linha, agora),
    gravacaoId,
    gravando: gravacaoId !== null,
    preCarregar: cargasEm(linha, agora, tempos),
    inputsSemSinal,
  };
}
