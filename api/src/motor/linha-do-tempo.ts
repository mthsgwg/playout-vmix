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

/** Estado da live na janela (§6.5); `desde` é o início do segmento em curso. */
type EstadoLive =
  | { fase: 'esperando'; desde: Instante }
  | { fase: 'noAr'; desde: Instante; entrada: Transicao }
  | { fase: 'congelada'; desde: Instante; entrada: Transicao; quedaEm: Instante }
  | { fase: 'caida'; quedaEm: Instante };

/**
 * Janela de uma live SRT em [inicio, ate), com `ate = min(limite, próximo fixo) > inicio` (§6.5).
 * ESPERANDO: plano de espera (contingência; no fim da paciência, a reserva) até o sinal chegar; toda entrada vinda
 * daqui usa a transição do item e define `inicioNoAr`. NO_AR: o sinal some e a live fica CONGELADA no ar; se ele
 * voltar antes de `quedaParaContingenciaMs`, nada muda. Vencido esse prazo, a queda conta pelo instante em que o
 * sinal sumiu: antes do fim da paciência, contingência e de volta a ESPERANDO (`inicioNoAr = null`: não é queda nem
 * consome a live); a partir dele, CAÍDA: contingência, e a volta em menos de `esperaVoltaMs` desde a queda põe a
 * live de novo no ar com corte (mesmo `inicioNoAr`); sem volta, encerrada.
 * Os eventos de sinal são processados em ordem; antes de cada um (e no fim, em `ate`), os prazos vencidos.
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
  const semLive = (): Trecho =>
    trecho(ate, null, segmentos.some((seg) => seg.fonte.tipo === 'reserva') ? 'reserva' : 'semSinal');

  const fonteLive: Fonte = { tipo: 'live', itemId: item.id, input: item.inputSrt };
  const fimPaciencia = inicio + tempos.reservaAposMs;
  const queda = tempos.quedaParaContingenciaMs;
  // Da queda ao encerramento; nunca antes da contingência entrar.
  const encerraApos = Math.max(tempos.esperaVoltaMs, queda);

  // A reserva começa no máximo uma vez por janela.
  let reservaComecou = false;
  const esperar = (de: Instante, a: Instante): void => {
    if (emitirPlanoDeEspera(item, de, a, fimPaciencia, !reservaComecou, fatos, emitir)) reservaComecou = true;
  };

  // Estado inicial: o último sinal até `inicio` (vale também o deixado por uma live anterior no mesmo input).
  const sinais = sinaisDoInput(item.inputSrt, fatos);
  const presenteNoInicio = sinais.findLast((f) => f.em <= inicio)?.presente ?? false;
  let estado: EstadoLive = presenteNoInicio
    ? { fase: 'noAr', desde: inicio, entrada: item.transicao }
    : { fase: 'esperando', desde: inicio };
  let inicioNoAr: Instante | null = presenteNoInicio ? inicio : null;

  const eventos = sinais.filter((f) => f.em > inicio && f.em < ate);
  for (const evento of [...eventos, null]) {
    const em = evento?.em ?? ate;

    // Prazos vencidos até `em`: um prazo no mesmo instante de um evento vence antes dele.
    if (estado.fase === 'congelada' && estado.quedaEm + queda <= em) {
      const contingenciaEm: Instante = estado.quedaEm + queda;
      emitir(estado.desde, contingenciaEm, fonteLive, estado.entrada);
      if (estado.quedaEm < fimPaciencia) {
        estado = { fase: 'esperando', desde: contingenciaEm };
        inicioNoAr = null;
      } else {
        estado = { fase: 'caida', quedaEm: estado.quedaEm };
      }
    }
    if (estado.fase === 'caida' && estado.quedaEm + encerraApos <= em) {
      const encerraEm = estado.quedaEm + encerraApos;
      emitir(estado.quedaEm + queda, encerraEm, CONTINGENCIA);
      return trecho(encerraEm, inicioNoAr, 'encerrada');
    }
    if (evento === null) break;

    switch (estado.fase) {
      case 'esperando':
        if (evento.presente) {
          esperar(estado.desde, em);
          estado = { fase: 'noAr', desde: em, entrada: item.transicao };
          inicioNoAr = em;
        }
        break;
      case 'noAr':
        if (!evento.presente) estado = { ...estado, fase: 'congelada', quedaEm: em };
        break;
      case 'congelada':
        if (evento.presente) estado = { fase: 'noAr', desde: estado.desde, entrada: estado.entrada };
        break;
      case 'caida':
        if (evento.presente) {
          emitir(estado.quedaEm + queda, em, CONTINGENCIA);
          estado = { fase: 'noAr', desde: em, entrada: CORTE };
        }
        break;
    }
  }

  switch (estado.fase) {
    case 'esperando':
      esperar(estado.desde, ate);
      return semLive();
    case 'noAr':
      emitir(estado.desde, ate, fonteLive, estado.entrada);
      return trecho(ate, inicioNoAr, ate === item.limite ? 'limite' : 'cortadoPorFixo');
    case 'congelada':
      // A janela acaba antes da contingência: a imagem fica no ar até `ate`, e a queda conta pelo que viraria.
      emitir(estado.desde, ate, fonteLive, estado.entrada);
      return estado.quedaEm < fimPaciencia ? semLive() : trecho(ate, inicioNoAr, 'encerrada');
    case 'caida':
      emitir(estado.quedaEm + queda, ate, CONTINGENCIA);
      return trecho(ate, inicioNoAr, 'encerrada');
  }
}

/**
 * Plano de espera da live em [de, ate): contingência até o fim da paciência; dali (ou de `de`, se já passou), com
 * `comReserva`, a reserva do começo do arquivo até acabar ou falhar; depois contingência. Devolve se a reserva
 * começou (chegou a vez dela antes de `ate`).
 */
function emitirPlanoDeEspera(
  item: ItemLive,
  de: Instante,
  ate: Instante,
  fimPaciencia: Instante,
  comReserva: boolean,
  fatos: readonly Fato[],
  emitir: (de: Instante, a: Instante, fonte: Fonte) => void,
): boolean {
  const reservaEm = Math.min(Math.max(de, fimPaciencia), ate);
  emitir(de, reservaEm, CONTINGENCIA);

  const reserva = comReserva && reservaEm < ate ? item.reserva : null;
  let reservaAte = reservaEm;
  if (reserva) {
    const fimNatural = Math.min(reservaEm + reserva.duracaoMs, ate);
    const falhouEm = primeiraFalha(item.id, 'reserva', fimNatural, fatos);
    reservaAte = falhouEm === null ? fimNatural : Math.max(reservaEm, falhouEm);
    emitir(reservaEm, reservaAte, { tipo: 'reserva', itemId: item.id, caminho: reserva.caminho });
  }

  emitir(reservaAte, ate, CONTINGENCIA);
  return reserva !== null;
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
