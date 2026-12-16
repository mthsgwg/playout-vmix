import type { SituacaoNoAr } from '@/api/tipos';
import { horaDe } from '@/lib/tempo';

/** O trecho da linha do tempo que está no ar (`SituacaoNoAr.atual`), quando há motor. */
export type Trecho = NonNullable<SituacaoNoAr['atual']>;

/**
 * O que o cartão "NO AR" diz fora da execução: 'a grade começa às HH:MM' (antes), 'preparando: primeiro item às HH:MM'
 * (os minutos do preparo) ou 'grade encerrada às HH:MM'; `null` em `noAr` e `semGrade`.
 */
export function textoDaFase(s: SituacaoNoAr): string | null {
  switch (s.fase) {
    case 'antes':
      return s.inicioDaGrade === null ? null : `a grade começa às ${horaDe(s.inicioDaGrade)}`;
    case 'preparo':
      return s.inicioDaGrade === null ? null : `preparando: primeiro item às ${horaDe(s.inicioDaGrade)}`;
    case 'encerrada':
      return s.fimDaGrade === null ? null : `grade encerrada às ${horaDe(s.fimDaGrade)}`;
    case 'noAr':
    case 'semGrade':
      return null;
  }
}

/** Quanto do trecho atual já passou, de 0 a 1; `null` sem trecho com início e fim (a Rede Minas antes do primeiro item). */
export function progresso(s: SituacaoNoAr): number | null {
  const trecho = s.atual;
  if (trecho === null || trecho.inicio === null || trecho.fim === null || trecho.fim <= trecho.inicio) return null;
  return Math.min(1, Math.max(0, (s.agora - trecho.inicio) / (trecho.fim - trecho.inicio)));
}

/**
 * O título do cartão "NO AR": o nome do item (gravado, live ou Rede Minas); 'Reserva de <live>'; 'Contingência', ou
 * 'Contingência (<live> sem sinal)' na janela de uma live (a contingência só fica no ar ali enquanto falta o sinal; com
 * sinal, a live corta na hora); 'Rede Minas' fora de um item (antes do primeiro, depois do último).
 */
export function tituloDoTrecho(trecho: Trecho): string {
  switch (trecho.fonte) {
    case 'gravado':
    case 'live':
      return trecho.nome ?? trecho.itemId ?? '';
    case 'reserva':
      return `Reserva de ${trecho.nome ?? trecho.itemId ?? 'live'}`;
    case 'contingencia':
      return trecho.nome === null ? 'Contingência' : `Contingência (${trecho.nome} sem sinal)`;
    case 'redeMinas':
      return trecho.nome ?? 'Rede Minas';
  }
}

/** 'HH:MM → HH:MM'; o trecho que vem do começo do dia, 'até HH:MM'; o que vai até o fim dele, 'desde HH:MM'. */
export function horarioDoTrecho(trecho: Trecho): string | null {
  if (trecho.inicio !== null && trecho.fim !== null) return `${horaDe(trecho.inicio)} → ${horaDe(trecho.fim)}`;
  if (trecho.fim !== null) return `até ${horaDe(trecho.fim)}`;
  if (trecho.inicio !== null) return `desde ${horaDe(trecho.inicio)}`;
  return null;
}

/**
 * A linha da "Grade de hoje" que está no ar; -1 se nenhuma (a Rede Minas fora de um item, ou sem motor; a do item Rede
 * Minas tem linha, pelo `itemId`). Pela fonte do trecho atual, não
 * só pelo horário: a contingência que segura a live esperando o sinal cobre o mesmo instante que a janela da live, e só
 * uma das duas está no ar.
 */
export function indiceNoAr(s: SituacaoNoAr): number {
  const trecho = s.atual;
  if (trecho === null) return -1;
  return s.lista.findIndex(
    (linha) =>
      linha.inicio <= s.agora &&
      s.agora < linha.fim &&
      (trecho.fonte === 'contingencia'
        ? linha.tipo === 'contingencia'
        : linha.tipo === 'item' && linha.itemId === trecho.itemId),
  );
}
