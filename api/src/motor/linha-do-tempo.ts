import {
  Desfecho,
  Fato,
  Fonte,
  GradeDoDia,
  Instante,
  Item,
  ItemGravado,
  JanelaItem,
  Linha,
  Segmento,
  Tempos,
  Transicao,
} from './tipos';

const CORTE: Transicao = { tipo: 'corte' };

interface Trecho {
  fim: Instante;
  segmentos: Segmento[];
  janela: JanelaItem;
}

function horarioFixo(item: Item): Instante | null {
  return item.inicio.tipo === 'fixo' ? item.inicio.horario : null;
}

/** F(i): horário do primeiro item posterior a i com início fixo; +Infinity se não houver. */
function proximosFixos(itens: readonly Item[]): Instante[] {
  const proximos: Instante[] = new Array(itens.length);
  let proximo = Infinity;
  for (let i = itens.length - 1; i >= 0; i--) {
    proximos[i] = proximo;
    proximo = horarioFixo(itens[i]) ?? proximo;
  }
  return proximos;
}

/** Primeira (a mais antiga) falha do arquivo do próprio item anterior a `antes`. */
function primeiraFalhaDoItem(itemId: string, antes: Instante, fatos: readonly Fato[]): Instante | null {
  let primeira: Instante | null = null;
  for (const fato of fatos) {
    if (fato.tipo !== 'arquivoFalhou' || fato.itemId !== itemId || fato.alvo !== 'item') continue;
    if (fato.em < antes && (primeira === null || fato.em < primeira)) primeira = fato.em;
  }
  return primeira;
}

function trechoGravado(item: ItemGravado, inicio: Instante, proximoFixo: Instante, fatos: readonly Fato[]): Trecho {
  const fimNatural = inicio + item.arquivo.duracaoMs;
  let fim = Math.min(fimNatural, proximoFixo);

  const falhouEm = primeiraFalhaDoItem(item.id, fim, fatos);
  if (falhouEm !== null) fim = Math.max(inicio, falhouEm);

  const desfecho: Desfecho = falhouEm !== null ? 'falhou' : fimNatural > proximoFixo ? 'cortadoPorFixo' : 'ok';
  const noAr = fim > inicio;

  return {
    fim,
    segmentos: noAr
      ? [
          {
            inicio,
            fim,
            fonte: { tipo: 'gravado', itemId: item.id, caminho: item.arquivo.caminho },
            itemId: item.id,
            entrada: item.transicao,
          },
        ]
      : [],
    janela: { itemId: item.id, inicio, fim, inicioNoAr: noAr ? inicio : null, desfecho },
  };
}

function chaveDaFonte(fonte: Fonte): string {
  switch (fonte.tipo) {
    case 'redeMinas':
    case 'contingencia':
      return JSON.stringify([fonte.tipo]);
    case 'gravado':
    case 'reserva':
      return JSON.stringify([fonte.tipo, fonte.itemId, fonte.caminho]);
    case 'live':
      return JSON.stringify([fonte.tipo, fonte.itemId, fonte.input]);
  }
}

/** Funde segmentos adjacentes com a mesma fonte e o mesmo itemId; mantém a entrada do primeiro. */
function fundirAdjacentes(segmentos: readonly Segmento[]): Segmento[] {
  const fundidos: Segmento[] = [];
  for (const segmento of segmentos) {
    const ultimo = fundidos[fundidos.length - 1];
    if (ultimo && ultimo.itemId === segmento.itemId && chaveDaFonte(ultimo.fonte) === chaveDaFonte(segmento.fonte)) {
      fundidos[fundidos.length - 1] = { ...ultimo, fim: segmento.fim };
    } else {
      fundidos.push(segmento);
    }
  }
  return fundidos;
}

/**
 * Projeta o dia inteiro em segmentos de fonte e em janelas por item.
 * Pré-condição: `validarGrade(grade)` sem problemas.
 */
export function linhaDoTempo(grade: GradeDoDia, fatos: readonly Fato[], tempos: Tempos): Linha {
  const itens = grade.itens;
  const proximos = proximosFixos(itens);

  const primeiroHorario = horarioFixo(itens[0]);
  if (primeiroHorario === null) throw new Error('grade inválida: o primeiro item precisa ser fixo');
  let cursor: Instante = primeiroHorario;

  const segmentos: Segmento[] = [
    { inicio: -Infinity, fim: cursor, fonte: { tipo: 'redeMinas' }, itemId: null, entrada: CORTE },
  ];
  const janelas: JanelaItem[] = [];

  itens.forEach((item, i) => {
    const fixo = horarioFixo(item);
    const inicio = fixo ?? cursor;

    // R3: sobra antes de um item fixo vira contingência.
    if (fixo !== null && cursor < fixo) {
      segmentos.push({ inicio: cursor, fim: fixo, fonte: { tipo: 'contingencia' }, itemId: null, entrada: CORTE });
    }

    // Sem espaço algum antes do próximo fixo: o item é pulado e o cursor não anda.
    if (inicio >= proximos[i]) {
      janelas.push({ itemId: item.id, inicio, fim: inicio, inicioNoAr: null, desfecho: 'pulado' });
      return;
    }

    if (item.tipo === 'live') throw new Error('live: Tarefa 3');

    const trecho = trechoGravado(item, inicio, proximos[i], fatos);
    segmentos.push(...trecho.segmentos);
    janelas.push(trecho.janela);
    cursor = trecho.fim;
  });

  segmentos.push({ inicio: cursor, fim: Infinity, fonte: { tipo: 'redeMinas' }, itemId: null, entrada: CORTE });

  return { segmentos: fundirAdjacentes(segmentos), janelas };
}
