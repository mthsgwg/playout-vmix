import { baseDoGc } from './estado-desejado';
import { AcaoGc, Desfecho, GradeDoDia, Instante, Item, JanelaItem, Linha } from './tipos';

export interface LinhaRegistro {
  itemId: string;
  nome: string;
  previstoInicio: Instante;
  previstoFim: Instante;
  realInicio: Instante;
  realFim: Instante;
  /** Quando a live (ou o gravado) entrou no ar de fato dentro da janela; `null` se não chegou a entrar. */
  inicioNoAr: Instante | null;
  desfecho: Desfecho;
}

/** Uma ação de GC de um item já terminado: quando estava prevista e quando de fato esteve no ar. */
export interface LinhaRegistroGc {
  itemId: string;
  gcPadraoId: string;
  previstoInicio: Instante;
  /** `null` (junto com `realFim`) quando o GC não chegou a ir ao ar: o item não entrou, ou a janela acabou antes. */
  realInicio: Instante | null;
  realFim: Instante | null;
}

/**
 * Exige que a `linha` seja desta grade: uma janela por item, na ordem da grade, com o mesmo `itemId` no mesmo índice. É
 * assim que o par item/janela é feito (ids não são necessariamente únicos), então uma linha de outra grade daria
 * registro trocado sem erro nenhum.
 */
function exigirDaGrade(grade: GradeDoDia, linha: Linha): void {
  const daGrade =
    linha.janelas.length === grade.itens.length &&
    grade.itens.every((item, indice) => linha.janelas[indice].itemId === item.id);
  if (!daGrade) throw new Error('linha de outra grade');
}

/**
 * O que já foi ao ar: uma linha por item cuja janela na `linha` (o que aconteceu) terminou até `agora`
 * (`fim <= agora`), na ordem da grade. Real, entrada no ar e desfecho vêm da `linha`; previsto, da janela do mesmo item
 * no `nominal` (`planoNominal`). As duas linhas precisam ser da grade (`Error('linha de outra grade')`).
 */
export function registro(grade: GradeDoDia, linha: Linha, nominal: Linha, agora: Instante): LinhaRegistro[] {
  exigirDaGrade(grade, linha);
  exigirDaGrade(grade, nominal);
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
      inicioNoAr: real.inicioNoAr,
      desfecho: real.desfecho,
    });
  }
  return linhas;
}

/**
 * Quando o GC esteve no ar de fato: o intervalo dele (`baseDoGc` até `base + duração`, recortado pela janela do item)
 * cruzado com os segmentos em que a fonte própria do item (gravado ou live, não reserva nem contingência) está no ar. É
 * do primeiro ao último trecho em comum; sem trecho em comum, ou com o item que não entrou no ar, `null`.
 */
function realDoGc(
  item: Item,
  gc: AcaoGc,
  janela: JanelaItem,
  linha: Linha,
): Pick<LinhaRegistroGc, 'realInicio' | 'realFim'> {
  let realInicio: Instante | null = null;
  let realFim: Instante | null = null;
  if (janela.inicioNoAr !== null) {
    const base = baseDoGc(item, gc, janela.inicioNoAr);
    const de = Math.max(base, janela.inicio);
    const ate = Math.min(base + gc.duracaoMs, janela.fim);
    for (const { inicio, fim, fonte } of linha.segmentos) {
      if ((fonte.tipo !== 'gravado' && fonte.tipo !== 'live') || fonte.itemId !== item.id) continue;
      const entra = Math.max(inicio, de);
      const sai = Math.min(fim, ate);
      if (entra >= sai) continue;
      realInicio ??= entra;
      realFim = sai;
    }
  }
  return { realInicio, realFim };
}

/**
 * Os GCs que já passaram: uma linha por ação de GC de cada item cuja janela na `linha` terminou até `agora`, na ordem da
 * grade e das ações. O previsto é a base do GC no `nominal` (a mesma regra do ar: `baseDoGc`; o item que o nominal pula
 * conta do início da janela); o real, o que de fato esteve no ar (`realDoGc`). As duas linhas precisam ser da grade
 * (`Error('linha de outra grade')`).
 */
export function registroDeGcs(grade: GradeDoDia, linha: Linha, nominal: Linha, agora: Instante): LinhaRegistroGc[] {
  exigirDaGrade(grade, linha);
  exigirDaGrade(grade, nominal);
  const linhas: LinhaRegistroGc[] = [];
  grade.itens.forEach((item, indice) => {
    const janela = linha.janelas[indice];
    if (janela.fim > agora) return;
    const prevista = nominal.janelas[indice];
    for (const gc of item.gcs) {
      linhas.push({
        itemId: item.id,
        gcPadraoId: gc.gcPadraoId,
        previstoInicio: baseDoGc(item, gc, prevista.inicioNoAr ?? prevista.inicio),
        ...realDoGc(item, gc, janela, linha),
      });
    }
  });
  return linhas;
}
