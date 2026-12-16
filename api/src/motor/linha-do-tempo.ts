import {
  Desfecho,
  Fato,
  Fonte,
  GradeDoDia,
  Instante,
  Item,
  ItemGravado,
  ItemLive,
  ItemRede,
  JanelaItem,
  Linha,
  Segmento,
  Tempos,
  Transicao,
} from './tipos';
import { VideoDaContingencia, saidaDaContingencia, videosDaContingencia } from './saida-da-contingencia';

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

/**
 * Caminho do arquivo `alvo` que o item usa agora: o do gravado (`item`) ou o da reserva da live (`reserva`); `null` se
 * o item não tem esse arquivo. Uma falha de arquivo (`arquivoFalhou`) só vale se o `caminho` dela é este: a de um
 * arquivo que a edição da grade trocou não vale para o novo (nem na linha do tempo nem nos avisos).
 */
export function caminhoAtual(item: Item, alvo: 'item' | 'reserva'): string | null {
  if (alvo === 'item') return item.tipo === 'gravado' ? item.arquivo.caminho : null;
  return item.tipo === 'live' ? (item.reserva?.caminho ?? null) : null;
}

/** Primeira (a mais antiga) falha do arquivo `alvo` que o item usa agora (`caminhoAtual`) anterior a `antes`. */
function primeiraFalha(item: Item, alvo: 'item' | 'reserva', antes: Instante, fatos: readonly Fato[]): Instante | null {
  const caminho = caminhoAtual(item, alvo);
  let primeira: Instante | null = null;
  for (const fato of fatos) {
    if (fato.tipo !== 'arquivoFalhou' || fato.itemId !== item.id || fato.alvo !== alvo) continue;
    if (fato.caminho !== caminho) continue;
    if (fato.em < antes && (primeira === null || fato.em < primeira)) primeira = fato.em;
  }
  return primeira;
}

function trechoGravado(item: ItemGravado, inicio: Instante, proximoFixo: Instante, fatos: readonly Fato[]): Trecho {
  const fimNatural = inicio + item.arquivo.duracaoMs;
  let fim = Math.min(fimNatural, proximoFixo);

  const falhouEm = primeiraFalha(item, 'item', fim, fatos);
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
            fonte: {
              tipo: 'gravado',
              itemId: item.id,
              caminho: item.arquivo.caminho,
              // Só quando há corte no começo: sem ele, a fonte fica como sempre foi (a grade é comparada por valor).
              ...(item.arquivo.inicioMs !== undefined && { inicioMs: item.arquivo.inicioMs }),
            },
            itemId: item.id,
            entrada: item.transicao,
          },
        ]
      : [],
    janela: { itemId: item.id, inicio, fim, inicioNoAr: noAr ? inicio : null, desfecho },
  };
}

/**
 * A Rede Minas do item, de `inicio` até o próximo FIXO (a Rede Minas no ar, com a transição do item). Sem FIXO depois
 * (`Infinity`: o último item), a grade acaba no início dele: sem segmento, e a Rede Minas que fecha o dia segue dali.
 * Não tem arquivo nem sinal que falhe: o desfecho é sempre `ok`.
 */
function trechoRede(item: ItemRede, inicio: Instante, proximoFixo: Instante): Trecho {
  const ultimo = proximoFixo === Infinity;
  const fim = ultimo ? inicio : proximoFixo;
  return {
    fim,
    segmentos: ultimo
      ? []
      : [{ inicio, fim, fonte: { tipo: 'redeMinas' }, itemId: item.id, entrada: item.transicao }],
    janela: { itemId: item.id, inicio, fim, inicioNoAr: inicio, desfecho: 'ok' },
  };
}

/** Fatos de sinal do input, em ordem de `em` (empates mantêm a ordem recebida). */
function sinaisDoInput(input: string, fatos: readonly Fato[]): Sinal[] {
  return fatos.filter((f): f is Sinal => f.tipo === 'sinal' && f.input === input).sort((a, b) => a.em - b.em);
}

/**
 * Estado da live na janela (§6.5); `desde` é o início do segmento em curso (em CONFIRMANDO, o do plano de espera).
 * `comecaEm`: a partir de quando a live no ar conta como começada (R2); `-Infinity` depois de uma volta de CAÍDA.
 * VOLTANDO: o sinal voltou da queda com a contingência no ar, e a live volta no `prazo` (o fim do vídeo da vez).
 */
type EstadoLive =
  | { fase: 'esperando'; desde: Instante }
  | { fase: 'confirmando'; desde: Instante; sinalEm: Instante; prazo: Instante }
  | { fase: 'noAr'; desde: Instante; entrada: Transicao; comecaEm: Instante }
  | { fase: 'congelada'; desde: Instante; entrada: Transicao; comecaEm: Instante; quedaEm: Instante }
  | { fase: 'caida'; quedaEm: Instante }
  | { fase: 'voltando'; quedaEm: Instante; prazo: Instante };

/**
 * Janela de uma live SRT em [inicio, ate), com `ate = min(limite, próximo fixo) > inicio` (§6.5); a janela que acaba
 * com a contingência no ar passa de `ate` até o fim do vídeo da vez (abaixo).
 * Toda saída da contingência segue a regra do fim do vídeo (`saidaDaContingencia`, §3 do desenho da contingência no
 * fim do vídeo): a contingência no ar sai no fim do vídeo da vez da lista, nunca depois do próximo FIXO; sem vídeo
 * sabido, sai na hora.
 * ESPERANDO: plano de espera (contingência; no fim da paciência, a reserva, que também entra no fim do vídeo da vez)
 * até o sinal chegar. Com a contingência no ar, a live entra no fim do vídeo da vez: CONFIRMANDO até ali (na hora, se
 * não há vídeo sabido). Com a reserva no ar (R1), CONFIRMANDO: a reserva segue, e a live só entra no prazo, o menor
 * entre `liveEstavelMs` de sinal e o fim da reserva (fim do arquivo ou falha). Em CONFIRMANDO, um `ausente` antes do
 * prazo, ou nele (nunca se corta para um input sem sinal), volta a ESPERANDO sem mudar nada no ar, e a janela que acaba
 * antes do prazo acaba sem a live; se a reserva chega a hora no mesmo fim de vídeo da live, a live ganha. Toda entrada
 * vinda daqui usa a transição do item e define `inicioNoAr`; a contagem de R2 vale desde o sinal, não desde a
 * entrada. Os sinais vêm datados de quando mudaram, e o `ausente` é percebido depois (em geral 1 a 2 s; até 10 s quando
 * o detector fica sem snapshot utilizável): o que chega depois do prazo, datado antes dele, desfaz um corte que já foi
 * ao ar (a imagem parada fica pelo tempo da detecção mais o da recarga da reserva, e a reserva volta na posição do
 * relógio).
 * NO_AR: a live só conta como começada (R2) com `liveEstavelMs` de sinal contínuo desde o `presente` que a trouxe. O
 * sinal some e a live fica CONGELADA no ar; se ele voltar antes de `quedaParaContingenciaMs`, nada muda no ar (a volta
 * da live não começada recomeça a contagem). Vencido esse prazo, a queda conta pelo instante em que o sinal sumiu:
 * antes do fim da paciência ou de a live começar, é pisco: contingência e de volta a ESPERANDO (`inicioNoAr = null`:
 * não é queda nem consome a live; a reserva ainda entra se não começou); senão, CAÍDA: contingência, e a volta em menos
 * de `esperaVoltaMs` desde a queda põe a live de novo no ar com corte (mesmo `inicioNoAr`) no fim do vídeo da vez:
 * VOLTANDO até ali, mesmo depois de `esperaVoltaMs` (ela voltou dentro do prazo), e um `ausente` antes do fim (ou nele)
 * volta a CAÍDA com a mesma queda. Sem volta, encerrada em `queda + esperaVoltaMs`; o sinal que volta depois disso não
 * traz a live.
 * A janela que acaba com a contingência no ar (a live encerrada, ou ESPERANDO, CONFIRMANDO, CAÍDA e VOLTANDO em `ate`)
 * acaba no fim do vídeo da vez, e o item EM SEGUIDA (ou a Rede Minas) entra ali com a transição dele; antes de um item
 * FIXO ela acaba onde acabaria, e a sobra até ele segue a contingência (R3).
 * Os eventos de sinal são processados em ordem; antes de cada um (e no fim, em `ate`), os prazos vencidos (um prazo no
 * mesmo instante de um evento vence antes dele, menos o da confirmação e o da volta). O futuro assume que o último
 * sinal observado persiste.
 */
function trechoLive(
  item: ItemLive,
  inicio: Instante,
  ate: Instante,
  fatos: readonly Fato[],
  tempos: Tempos,
  videos: readonly VideoDaContingencia[],
  proximoFixo: Instante,
  seguinte: Transicao | null,
): Trecho {
  const segmentos: Segmento[] = [];
  const emitir = (de: Instante, a: Instante, fonte: Fonte, entrada: Transicao = CORTE): void => {
    if (a > de) segmentos.push({ inicio: de, fim: a, fonte, itemId: item.id, entrada });
  };
  const trecho = (fim: Instante, inicioNoAr: Instante | null, desfecho: Desfecho): Trecho => ({
    fim,
    segmentos,
    janela: { itemId: item.id, inicio, fim, inicioNoAr, desfecho },
  });
  const semLive = (fim: Instante): Trecho =>
    trecho(fim, null, segmentos.some((seg) => seg.fonte.tipo === 'reserva') ? 'reserva' : 'semSinal');

  // Quando a contingência no ar em `x` sai para uma entrada com `transicao`: no fim do vídeo da vez, nunca depois do
  // próximo FIXO.
  const sair = (x: Instante, transicao: Transicao): Instante =>
    saidaDaContingencia(x, videos, tempos, transicao, proximoFixo);
  const sairComCorte = (x: Instante): Instante => sair(x, CORTE);
  // Fim da janela que acaba em `x` com a contingência no ar: o seguinte EM SEGUIDA (ou a Rede Minas) entra no fim do
  // vídeo; antes de um FIXO, em `x` (a sobra R3 segue a contingência, e o FIXO corta na hora).
  const fimComContingencia = (x: Instante): Instante => (seguinte ? sair(x, seguinte) : x);

  const fonteLive: Fonte = { tipo: 'live', itemId: item.id, input: item.inputSrt };
  const fimPaciencia = inicio + tempos.reservaAposMs;
  const queda = tempos.quedaParaContingenciaMs;
  const estavel = tempos.liveEstavelMs;
  // Da queda ao encerramento; nunca antes da contingência entrar.
  const encerraApos = Math.max(tempos.esperaVoltaMs, queda);
  // Queda antes do fim da paciência ou de a live começar: pisco (volta a esperar, não consome a live).
  const ehPisco = (quedaEm: Instante, comecaEm: Instante): boolean => quedaEm < Math.max(fimPaciencia, comecaEm);

  // A reserva começa no máximo uma vez por janela.
  let reservaComecou = false;
  const plano = (de: Instante, a: Instante): PedacoDeEspera[] =>
    planoDeEspera(item, de, a, fimPaciencia, !reservaComecou, fatos, sairComCorte);
  // Emite o plano de espera em [de, a); devolve a fonte no ar em `a` (a do último pedaço não vazio), `null` sem nenhum.
  const esperar = (de: Instante, a: Instante): Fonte | null => {
    let noAr: Fonte | null = null;
    for (const pedaco of plano(de, a)) {
      emitir(pedaco.de, pedaco.a, pedaco.fonte);
      if (pedaco.fonte.tipo === 'reserva') reservaComecou = true;
      if (pedaco.a > pedaco.de) noAr = pedaco.fonte;
    }
    return noAr;
  };
  // Fim da reserva, se é ela que o plano de espera desde `desde` tem no ar em `em` (R1); senão `null`.
  const fimDaReservaNoAr = (desde: Instante, em: Instante): Instante | null => {
    const noAr = plano(desde, ate).find((pedaco) => pedaco.de <= em && em < pedaco.a);
    return noAr?.fonte.tipo === 'reserva' ? noAr.a : null;
  };

  // Estado inicial: o último sinal até `inicio` (vale também o deixado por uma live anterior no mesmo input).
  const sinais = sinaisDoInput(item.inputSrt, fatos);
  const presenteNoInicio = sinais.findLast((f) => f.em <= inicio)?.presente ?? false;
  let estado: EstadoLive = presenteNoInicio
    ? { fase: 'noAr', desde: inicio, entrada: item.transicao, comecaEm: inicio + estavel }
    : { fase: 'esperando', desde: inicio };
  let inicioNoAr: Instante | null = presenteNoInicio ? inicio : null;

  const eventos = sinais.filter((f) => f.em > inicio && f.em < ate);
  for (const evento of [...eventos, null]) {
    const em = evento?.em ?? ate;

    // Prazos vencidos até `em`: um prazo no mesmo instante de um evento vence antes dele, menos o da confirmação e o da
    // volta (o `ausente` no próprio prazo ainda é pisco, ou a mesma queda), que também não vencem no fim da janela.
    if (estado.fase === 'confirmando' && estado.prazo < em) {
      const prazo: Instante = estado.prazo;
      esperar(estado.desde, prazo);
      estado = { fase: 'noAr', desde: prazo, entrada: item.transicao, comecaEm: estado.sinalEm + estavel };
      inicioNoAr = prazo;
    }
    if (estado.fase === 'voltando' && estado.prazo < em) {
      const prazo: Instante = estado.prazo;
      emitir(estado.quedaEm + queda, prazo, CONTINGENCIA);
      estado = { fase: 'noAr', desde: prazo, entrada: CORTE, comecaEm: -Infinity };
    }
    if (estado.fase === 'congelada' && estado.quedaEm + queda <= em) {
      const contingenciaEm: Instante = estado.quedaEm + queda;
      emitir(estado.desde, contingenciaEm, fonteLive, estado.entrada);
      if (ehPisco(estado.quedaEm, estado.comecaEm)) {
        estado = { fase: 'esperando', desde: contingenciaEm };
        inicioNoAr = null;
      } else {
        estado = { fase: 'caida', quedaEm: estado.quedaEm };
      }
    }
    if (estado.fase === 'caida' && estado.quedaEm + encerraApos <= em) {
      // Encerrada; a contingência fica até o fim do vídeo que roda no encerramento.
      const fim = fimComContingencia(estado.quedaEm + encerraApos);
      emitir(estado.quedaEm + queda, fim, CONTINGENCIA);
      return trecho(fim, inicioNoAr, 'encerrada');
    }
    if (evento === null) break;

    switch (estado.fase) {
      case 'esperando':
        if (evento.presente) {
          const fimDaReserva = fimDaReservaNoAr(estado.desde, em);
          if (fimDaReserva !== null) {
            // R1: a reserva no ar não sai por um pisco; a live só entra no prazo.
            const prazo = Math.min(em + estavel, fimDaReserva);
            estado = { fase: 'confirmando', desde: estado.desde, sinalEm: em, prazo };
          } else {
            // Com a contingência no ar, a live entra no fim do vídeo da vez: a mesma espera de CONFIRMANDO.
            const prazo = sair(em, item.transicao);
            if (prazo > em) {
              estado = { fase: 'confirmando', desde: estado.desde, sinalEm: em, prazo };
            } else {
              esperar(estado.desde, em);
              estado = { fase: 'noAr', desde: em, entrada: item.transicao, comecaEm: em + estavel };
              inicioNoAr = em;
            }
          }
        }
        break;
      case 'confirmando':
        // Pisco: o plano de espera segue como estava (a reserva continua de onde está, sem novo corte).
        if (!evento.presente) estado = { fase: 'esperando', desde: estado.desde };
        break;
      case 'noAr':
        if (!evento.presente) estado = { ...estado, fase: 'congelada', quedaEm: em };
        break;
      case 'congelada':
        if (evento.presente) {
          // A volta da live que ainda não tinha começado recomeça a contagem (R2).
          const comecaEm: Instante = estado.quedaEm < estado.comecaEm ? em + estavel : estado.comecaEm;
          estado = { fase: 'noAr', desde: estado.desde, entrada: estado.entrada, comecaEm };
        }
        break;
      case 'caida':
        if (evento.presente) {
          // A live volta no fim do vídeo da vez, com corte (VOLTANDO até ali); sem vídeo sabido, na hora.
          const prazo = sairComCorte(em);
          if (prazo > em) {
            estado = { fase: 'voltando', quedaEm: estado.quedaEm, prazo };
          } else {
            emitir(estado.quedaEm + queda, em, CONTINGENCIA);
            estado = { fase: 'noAr', desde: em, entrada: CORTE, comecaEm: -Infinity };
          }
        }
        break;
      case 'voltando':
        // O sinal some antes do fim do vídeo: a mesma queda, com o mesmo prazo de encerramento.
        if (!evento.presente) estado = { fase: 'caida', quedaEm: estado.quedaEm };
        break;
    }
  }

  switch (estado.fase) {
    case 'esperando':
    case 'confirmando': {
      const fim = esperar(estado.desde, ate)?.tipo === 'contingencia' ? fimComContingencia(ate) : ate;
      emitir(ate, fim, CONTINGENCIA);
      return semLive(fim);
    }
    case 'noAr':
      emitir(estado.desde, ate, fonteLive, estado.entrada);
      return trecho(ate, inicioNoAr, ate === item.limite ? 'limite' : 'cortadoPorFixo');
    case 'congelada':
      // A janela acaba antes da contingência: a imagem fica no ar até `ate`, e a queda conta pelo que viraria (R4).
      emitir(estado.desde, ate, fonteLive, estado.entrada);
      return ehPisco(estado.quedaEm, estado.comecaEm) ? semLive(ate) : trecho(ate, inicioNoAr, 'encerrada');
    case 'caida':
    case 'voltando': {
      const fim = fimComContingencia(ate);
      emitir(estado.quedaEm + queda, fim, CONTINGENCIA);
      return trecho(fim, inicioNoAr, 'encerrada');
    }
  }
}

/** Um pedaço do plano de espera: [de, a) com a fonte; pode ser vazio. */
interface PedacoDeEspera {
  de: Instante;
  a: Instante;
  fonte: Fonte;
}

/**
 * Plano de espera da live em [de, ate), sem emitir: contingência até o fim da paciência, e dali até `sair(fim da
 * paciência)`, o fim do vídeo da vez; dali (ou de `de`, se a paciência já tinha acabado: não há contingência no ar
 * antes da reserva para esperar), com `comReserva`, a reserva do começo do arquivo até acabar ou falhar; depois
 * contingência. O pedaço da reserva vem (vazio, se ela já tinha falhado) sempre que chegou a vez dela antes de `ate`. É
 * a mesma conta para emitir a espera e para saber se a reserva está no ar quando o sinal chega (R1).
 */
function planoDeEspera(
  item: ItemLive,
  de: Instante,
  ate: Instante,
  fimPaciencia: Instante,
  comReserva: boolean,
  fatos: readonly Fato[],
  sair: (x: Instante) => Instante,
): PedacoDeEspera[] {
  const reservaEm = Math.min(de < fimPaciencia ? sair(fimPaciencia) : de, ate);
  const reserva = comReserva && reservaEm < ate ? item.reserva : null;
  if (!reserva) return [{ de, a: ate, fonte: CONTINGENCIA }];

  const fimNatural = Math.min(reservaEm + reserva.duracaoMs, ate);
  const falhouEm = primeiraFalha(item, 'reserva', fimNatural, fatos);
  const reservaAte = falhouEm === null ? fimNatural : Math.max(reservaEm, falhouEm);
  return [
    { de, a: reservaEm, fonte: CONTINGENCIA },
    { de: reservaEm, a: reservaAte, fonte: { tipo: 'reserva', itemId: item.id, caminho: reserva.caminho } },
    { de: reservaAte, a: ate, fonte: CONTINGENCIA },
  ];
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
 * A transição com que a contingência no fim de uma janela sai para o item seguinte: a dele, se é EM SEGUIDA; `CORTE`,
 * se não há seguinte (a Rede Minas); `null`, se ele é FIXO (a sobra R3 segue a contingência, e o FIXO corta na hora).
 */
function transicaoDoSeguinte(seguinte: Item | undefined): Transicao | null {
  if (!seguinte) return CORTE;
  return horarioFixo(seguinte) === null ? seguinte.transicao : null;
}

/**
 * Projeta o dia inteiro em segmentos de fonte e em janelas por item.
 * Pré-condição: `validarGrade(grade)` sem problemas.
 */
export function linhaDoTempo(grade: GradeDoDia, fatos: readonly Fato[], tempos: Tempos): Linha {
  const itens = grade.itens;
  const proximos = proximosFixos(itens);
  const videos = videosDaContingencia(fatos, tempos);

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

    let trecho: Trecho;
    switch (item.tipo) {
      case 'live':
        trecho = trechoLive(item, inicio, fimMaximo, fatos, tempos, videos, proximos[i], transicaoDoSeguinte(itens[i + 1]));
        break;
      case 'gravado':
        trecho = trechoGravado(item, inicio, proximos[i], fatos);
        break;
      case 'rede':
        trecho = trechoRede(item, inicio, proximos[i]);
        break;
    }
    segmentos.push(...trecho.segmentos);
    janelas.push(trecho.janela);
    cursor = trecho.fim;
  }

  segmentos.push({ inicio: cursor, fim: Infinity, fonte: { tipo: 'redeMinas' }, itemId: null, entrada: CORTE });

  return { segmentos: fundirAdjacentes(segmentos), janelas };
}
