import { InfoArquivo } from '../midia/arquivos';
import { episodioAntigo } from '../midia/episodio';
import { conflitos, Desfecho, GradeDoDia, Instante, Linha, planoNominal, Tempos } from '../motor';
import { textoDoConflito } from './textos';

/** O vídeo que o item levaria ao ar; `duracaoMs` é `null` se o ffprobe não leu. */
export type ArquivoPrevisto = InfoArquivo & { duracaoMs: number | null; antigo: boolean };

/** Um item da grade no plano previsto. */
export interface ItemPrevisto {
  itemId: string;
  /** A janela do item no plano nominal (com sinal em todas as lives). */
  inicio: Instante;
  fim: Instante;
  desfecho: Desfecho;
  /** O gravado: o vídeo que entraria (`null`: não achou). A live e a Rede Minas não têm. */
  arquivo: ArquivoPrevisto | null;
  /** A live: a reserva que entraria (`null`: sem reserva ou não achou). O gravado e a Rede Minas não têm. */
  reserva: ArquivoPrevisto | null;
}

/** O que a tela mostra de uma grade ou de um modelo antes de armar: horários, contingências, conflitos e problemas. */
export interface PlanoPrevisto {
  data: string;
  /** Um por item, na ordem da grade. */
  itens: ItemPrevisto[];
  /** A contingência entre itens: entre o início do primeiro e o fim do último. */
  contingencias: Array<{ inicio: Instante; fim: Instante }>;
  /** Os conflitos do plano, em texto; os de gravação não são de um item (`itemId` `null`). */
  conflitos: Array<{ itemId: string | null; texto: string }>;
  /** O que impede o item de ir ao ar como está (vídeo que falta, arquivo ilegível, input que não existe). */
  problemas: Array<{ itemId: string; texto: string }>;
}

/** O que o plano achou para um item: o vídeo do gravado, ou a reserva da live. */
export interface ArquivosDoItem {
  arquivo: ArquivoPrevisto | null;
  reserva: ArquivoPrevisto | null;
}

/** O arquivo como o plano o mostra: só as chaves de `ArquivoPrevisto`, marcado como antigo na data da grade. */
export const arquivoPrevisto = (info: InfoArquivo, duracaoMs: number | null, data: string): ArquivoPrevisto => ({
  caminho: info.caminho,
  modificadoEm: info.modificadoEm,
  tamanho: info.tamanho,
  duracaoMs,
  antigo: episodioAntigo(info, data),
});

/**
 * Os intervalos de contingência (o vMix no input de contingência) entre o início da primeira janela e o fim da última,
 * em ordem, com os que se tocam juntos num só. A rede Minas de antes do primeiro item e de depois do último não conta.
 */
export function contingenciasEntreItens(linha: Linha): Array<{ inicio: Instante; fim: Instante }> {
  if (linha.janelas.length === 0) return [];
  const comeco = linha.janelas[0].inicio;
  const fim = linha.janelas[linha.janelas.length - 1].fim;
  const intervalos: Array<{ inicio: Instante; fim: Instante }> = [];
  for (const segmento of linha.segmentos) {
    if (segmento.fonte.tipo !== 'contingencia' || segmento.inicio < comeco || segmento.fim > fim) continue;
    const ultimo = intervalos[intervalos.length - 1];
    if (ultimo !== undefined && ultimo.fim === segmento.inicio) ultimo.fim = segmento.fim;
    else intervalos.push({ inicio: segmento.inicio, fim: segmento.fim });
  }
  return intervalos;
}

/**
 * O plano da grade do motor: cada item com a janela do plano nominal e o arquivo que o serviço achou para ele
 * (`extras.arquivos`, por id), as contingências, os conflitos em texto e os problemas que o serviço já levantou. A
 * grade sem itens não tem plano (o motor exige o primeiro item): sai vazia.
 */
export function montarPlano(
  grade: GradeDoDia,
  tempos: Tempos,
  extras: { arquivos: ReadonlyMap<string, ArquivosDoItem>; problemas: PlanoPrevisto['problemas'] },
): PlanoPrevisto {
  if (grade.itens.length === 0) {
    return { data: grade.data, itens: [], contingencias: [], conflitos: [], problemas: extras.problemas };
  }
  const linha = planoNominal(grade, tempos);
  // `planoNominal` devolve uma janela por item, na ordem da grade.
  const itens = grade.itens.map((item, indice): ItemPrevisto => {
    const janela = linha.janelas[indice];
    const achados = extras.arquivos.get(item.id);
    return {
      itemId: item.id,
      inicio: janela.inicio,
      fim: janela.fim,
      desfecho: janela.desfecho,
      arquivo: item.tipo === 'gravado' ? (achados?.arquivo ?? null) : null,
      reserva: item.tipo === 'live' ? (achados?.reserva ?? null) : null,
    };
  });
  return {
    data: grade.data,
    itens,
    contingencias: contingenciasEntreItens(linha),
    conflitos: conflitos(grade, tempos).map((c) => ({
      itemId: c.tipo === 'gravacaoIncoerente' ? null : c.itemId,
      texto: textoDoConflito(c, grade),
    })),
    problemas: extras.problemas,
  };
}

/**
 * Os planos dos trechos de uma grade (`trechosDaGrade`), um depois do outro: os itens, as contingências, os conflitos e
 * os problemas de cada um, na ordem. O buraco entre dois trechos não é contingência: o motor de cada trecho tem a Rede
 * Minas antes do primeiro item dele.
 */
export const juntarPlanos = (data: string, planos: readonly PlanoPrevisto[]): PlanoPrevisto => ({
  data,
  itens: planos.flatMap((plano) => plano.itens),
  contingencias: planos.flatMap((plano) => plano.contingencias),
  conflitos: planos.flatMap((plano) => plano.conflitos),
  problemas: planos.flatMap((plano) => plano.problemas),
});
