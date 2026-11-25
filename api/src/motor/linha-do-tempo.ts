import {
  Desfecho,
  Fato,
  Fonte,
  GradeDoDia,
  Instante,
  Item,
  ItemGravado,
  ItemLive,
  JanelaItem,
  Linha,
  Segmento,
  Tempos,
  Transicao,
} from './tipos';

const CORTE: Transicao = { tipo: 'corte' };
const CONTINGENCIA: Fonte = { tipo: 'contingencia' };

type Sinal = Extract<Fato, { tipo: 'sinal' }>;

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

/** Primeira (a mais antiga) falha do arquivo `alvo` do item anterior a `antes`. */
function primeiraFalha(
  itemId: string,
  alvo: 'item' | 'reserva',
  antes: Instante,
  fatos: readonly Fato[],
): Instante | null {
  let primeira: Instante | null = null;
  for (const fato of fatos) {
    if (fato.tipo !== 'arquivoFalhou' || fato.itemId !== itemId || fato.alvo !== alvo) continue;
    if (fato.em < antes && (primeira === null || fato.em < primeira)) primeira = fato.em;
  }
  return primeira;
}

function trechoGravado(item: ItemGravado, inicio: Instante, proximoFixo: Instante, fatos: readonly Fato[]): Trecho {
  const fimNatural = inicio + item.arquivo.duracaoMs;
  let fim = Math.min(fimNatural, proximoFixo);

  const falhouEm = primeiraFalha(item.id, 'item', fim, fatos);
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

/** Fatos de sinal do input, em ordem de `em` (empates mantêm a ordem recebida). */
function sinaisDoInput(input: string, fatos: readonly Fato[]): Sinal[] {
  return fatos.filter((f): f is Sinal => f.tipo === 'sinal' && f.input === input).sort((a, b) => a.em - b.em);
}

/**
 * Janela de uma live SRT em [inicio, ate), com `ate = min(limite, próximo fixo) > inicio`.
 * AGUARDANDO (nunca foi ao ar): plano de espera (contingência, reserva, contingência) até o sinal chegar.
 * NO_AR: queda vira contingência após `quedaParaContingenciaMs`; sem volta em `esperaVoltaMs`, encerrada.
 * O futuro assume que o último sinal observado persiste.
 */
function trechoLive(item: ItemLive, inicio: Instante, ate: Instante, fatos: readonly Fato[], tempos: Tempos): Trecho {
  const segmentos: Segmento[] = [];
  const emitir = (de: Instante, a: Instante, fonte: Fonte, entrada: Transicao = CORTE): void => {
    if (a > de) segmentos.push({ inicio: de, fim: a, fonte, itemId: item.id, entrada });
  };
  const trecho = (fim: Instante, inicioNoAr: Instante | null, desfecho: Desfecho): Trecho => ({
    fim,
    segmentos,
    janela: { itemId: item.id, inicio, fim, inicioNoAr, desfecho },
  });

  // Estado inicial: o último sinal até `inicio` (vale também o deixado por uma live anterior no mesmo input).
  const sinais = sinaisDoInput(item.inputSrt, fatos);
  const presenteNoInicio = sinais.findLast((f) => f.em <= inicio)?.presente ?? false;
  const eventos = sinais.filter((f) => f.em > inicio && f.em < ate);

  // AGUARDANDO: o primeiro sinal presente corta o plano de espera.
  const chegou = presenteNoInicio ? -1 : eventos.findIndex((f) => f.presente);
  const inicioNoAr = presenteNoInicio ? inicio : chegou >= 0 ? eventos[chegou].em : null;
  emitirPlanoDeEspera(item, inicio, inicioNoAr ?? ate, fatos, tempos, emitir);
  if (inicioNoAr === null) {
    return trecho(ate, null, segmentos.some((seg) => seg.fonte.tipo === 'reserva') ? 'reserva' : 'semSinal');
  }

  // NO_AR: só a primeira entrada da live usa a transição do item.
  const fonteLive: Fonte = { tipo: 'live', itemId: item.id, input: item.inputSrt };
  let entrada = item.transicao;
  let liveDesde = inicioNoAr;
  let caiuEm: Instante | null = null;
  for (const { presente, em } of eventos.slice(chegou + 1)) {
    if (caiuEm !== null && em >= caiuEm + tempos.esperaVoltaMs) break;
    if (!presente && caiuEm === null) {
      caiuEm = em;
    } else if (presente && caiuEm !== null) {
      const contingenciaEm = caiuEm + tempos.quedaParaContingenciaMs;
      if (em >= contingenciaEm) {
        emitir(liveDesde, contingenciaEm, fonteLive, entrada);
        emitir(contingenciaEm, em, CONTINGENCIA);
        liveDesde = em;
        entrada = CORTE;
      }
      caiuEm = null;
    }
  }

  if (caiuEm === null) {
    emitir(liveDesde, ate, fonteLive, entrada);
    return trecho(ate, inicioNoAr, ate === item.limite ? 'limite' : 'cortadoPorFixo');
  }
  const fim = Math.min(caiuEm + tempos.esperaVoltaMs, ate);
  const contingenciaEm = Math.min(caiuEm + tempos.quedaParaContingenciaMs, fim);
  emitir(liveDesde, contingenciaEm, fonteLive, entrada);
  emitir(contingenciaEm, fim, CONTINGENCIA);
  return trecho(fim, inicioNoAr, 'encerrada');
}

/**
 * Plano da live que ainda não foi ao ar, em [inicio, ate): contingência; após `reservaAposMs`, a reserva
 * (se houver) até acabar ou falhar; depois contingência.
 */
function emitirPlanoDeEspera(
  item: ItemLive,
  inicio: Instante,
  ate: Instante,
  fatos: readonly Fato[],
  tempos: Tempos,
  emitir: (de: Instante, a: Instante, fonte: Fonte) => void,
): void {
  const reservaEm = Math.min(inicio + tempos.reservaAposMs, ate);
  emitir(inicio, reservaEm, CONTINGENCIA);

  let reservaAte = reservaEm;
  if (item.reserva) {
    const fimNatural = Math.min(reservaEm + item.reserva.duracaoMs, ate);
    const falhouEm = primeiraFalha(item.id, 'reserva', fimNatural, fatos);
    reservaAte = falhouEm === null ? fimNatural : Math.max(reservaEm, falhouEm);
    emitir(reservaEm, reservaAte, { tipo: 'reserva', itemId: item.id, caminho: item.reserva.caminho });
  }

  emitir(reservaAte, ate, CONTINGENCIA);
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

  for (let i = 0; i < itens.length; i++) {
    const item = itens[i];
    const fixo = horarioFixo(item);
    const inicio = fixo ?? cursor;

    // R3: sobra antes de um item fixo vira contingência.
    if (fixo !== null && cursor < fixo) {
      segmentos.push({ inicio: cursor, fim: fixo, fonte: CONTINGENCIA, itemId: null, entrada: CORTE });
    }

    // Sem espaço algum antes do próximo fixo (ou, na live, do limite): o item é pulado e o cursor não anda.
    const fimMaximo = item.tipo === 'live' ? Math.min(item.limite, proximos[i]) : proximos[i];
    if (inicio >= fimMaximo) {
      janelas.push({ itemId: item.id, inicio, fim: inicio, inicioNoAr: null, desfecho: 'pulado' });
      continue;
    }

    const trecho =
      item.tipo === 'live'
        ? trechoLive(item, inicio, fimMaximo, fatos, tempos)
        : trechoGravado(item, inicio, proximos[i], fatos);
    segmentos.push(...trecho.segmentos);
    janelas.push(trecho.janela);
    cursor = trecho.fim;
  }

  segmentos.push({ inicio: cursor, fim: Infinity, fonte: { tipo: 'redeMinas' }, itemId: null, entrada: CORTE });

  return { segmentos: fundirAdjacentes(segmentos), janelas };
}
