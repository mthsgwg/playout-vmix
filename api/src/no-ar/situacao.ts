import { dataDe } from '../grades/horarios';
import { contingenciasEntreItens } from '../grades/plano';
import { textoDoConflito } from '../grades/textos';
import {
  Conflito,
  conflitos,
  descreverNoAr,
  Desfecho,
  Fonte,
  GradeDoDia,
  Instante,
  Linha,
  Motor,
  Tempos,
} from '../motor';
import { Runtime } from '../runtime/runtime';
import { EstadoDoVigia } from '../runtime/vigia-do-vmix';
import { PlanoArmado } from './grades-no-ar';

/**
 * Onde está o dia: `antes` do preparo; `preparo` (do preparo, 10 min antes do primeiro item, até ele); `noAr` (do
 * primeiro item ao fim do último); `encerrada` (depois do fim, ou quando o runtime já encerrou o trecho atual da data);
 * `semGrade` (nem motor, nem grade armada hoje). Uma continuação abre um trecho novo: a data volta para `antes`.
 */
export type FaseDoDia = 'semGrade' | 'antes' | 'preparo' | 'noAr' | 'encerrada';

/** Uma linha da "Grade de hoje": um item, ou a contingência entre itens. */
export interface LinhaDoDia {
  tipo: 'item' | 'contingencia';
  itemId: string | null;
  nome: string | null;
  inicio: number;
  fim: number;
  /** O item: o desfecho da janela dele. A contingência: `null`. */
  desfecho: Desfecho | null;
  /** O texto do conflito do item no plano nominal; `null` sem conflito (e na contingência). */
  conflito: string | null;
}

/** O que está no ar agora, para a tela "No ar". */
export interface SituacaoNoAr {
  agora: number;
  fase: FaseDoDia;
  /** A data da grade da tela: a do motor, ou a da grade armada de hoje; `null` em `semGrade`. */
  data: string | null;
  /** O início da primeira janela da grade; `null` em `semGrade`. */
  inicioDaGrade: number | null;
  /** O fim da última janela da grade; `null` em `semGrade`. */
  fimDaGrade: number | null;
  manual: boolean;
  /** Desde quando o operador assumiu o manual (nesta execução do serviço); `null` fora do manual ou sem saber. */
  manualDesde: number | null;
  /** O texto dos avisos (`descreverNoAr`): "Missa no ar", "contingência no ar até 11h05 (reserva de Missa)"... */
  noAr: string | null;
  /**
   * O trecho da linha do tempo de agora. `itemId` e `nome` são `null` fora de um item (Rede Minas, contingência entre
   * itens). `inicio` é `null` no trecho que vem do começo do dia, e `fim`, no que vai até o fim dele.
   */
  atual: {
    itemId: string | null;
    nome: string | null;
    fonte: Fonte['tipo'];
    inicio: number | null;
    fim: number | null;
  } | null;
  /** O primeiro item que começa depois de agora (um item que vai ser pulado não conta). */
  proximo: { itemId: string; nome: string; inicio: number } | null;
  /** A grade do dia: com motor, pela linha dele (o que aconteceu de fato); sem, pelo plano nominal. */
  lista: LinhaDoDia[];
  sinais: Array<{ input: string; presente: boolean | null }>;
  /** Se o vMix está gravando, pela última leitura do runtime (há no máximo 15 s); `null` se não se sabe. */
  gravando: boolean | null;
  /** Os GCs que o motor conta como no ar e o fim da ação de cada um (`null`: nenhuma ação o põe no ar agora). */
  gcsNoAr: Array<{ gcPadraoId: string; ate: number | null }>;
  /**
   * O vigia do vMix (só memória): `null` sem vigia (sem `vmix.reabrir`), sem grade em andamento ou em manual; senão a
   * situação dele (`ok` até o vMix calar), desde quando e quantas tentativas de reabrir já houve.
   */
  vmix: EstadoDoVigia | null;
}

/** De onde a situação sai, toda da memória (o `PlayoutService` cumpre): nada de banco, disco nem rede. */
export interface FontesDaSituacao {
  readonly runtime: Pick<
    Runtime,
    'motor' | 'dataEmAndamento' | 'preparoMs' | 'tempos' | 'gravandoEm' | 'estadoDoVigia'
  >;
  planoArmadoDe(data: string): PlanoArmado | null;
  manualDesde(data: string): Instante | null;
  /** O runtime já encerrou o trecho atual da data (o do plano armado); o trecho novo de uma continuação, não. */
  encerrou(data: string): boolean;
}

/** O JSON não tem infinito: a ponta aberta da linha do tempo sai como `null`. */
const finito = (t: Instante): number | null => (Number.isFinite(t) ? t : null);

/**
 * Os conflitos do plano nominal de cada grade, calculados uma vez por objeto de grade: a tela consulta a cada 500 ms, e
 * a grade só muda trocando de objeto (edição, armar de novo).
 */
const conflitosGuardados = new WeakMap<GradeDoDia, Conflito[]>();

function conflitosDe(grade: GradeDoDia, tempos: Tempos): Conflito[] {
  let achados = conflitosGuardados.get(grade);
  if (achados === undefined) {
    achados = conflitos(grade, tempos);
    conflitosGuardados.set(grade, achados);
  }
  return achados;
}

const contingencia = ({ inicio, fim }: { inicio: Instante; fim: Instante }): LinhaDoDia => ({
  tipo: 'contingencia',
  itemId: null,
  nome: null,
  inicio,
  fim,
  desfecho: null,
  conflito: null,
});

/**
 * A grade do dia em linhas: cada item com a janela dele na `linha` e o texto do conflito dele em `conflitos` (os do
 * plano nominal), e a contingência entre itens (`contingenciasEntreItens`), em ordem de início. A contingência que
 * começa junto com um item vem antes dele (a que segura a live esperando o sinal), menos do item pulado, que não dura.
 */
export function listaDoDia(grade: GradeDoDia, linha: Linha, conflitos: readonly Conflito[]): LinhaDoDia[] {
  const textos = new Map<string, string>();
  for (const c of conflitos) {
    if (c.tipo !== 'gravacaoIncoerente' && !textos.has(c.itemId)) textos.set(c.itemId, textoDoConflito(c, grade));
  }
  const contingencias = contingenciasEntreItens(linha);
  const lista: LinhaDoDia[] = [];
  let proxima = 0;
  // `linha` tem uma janela por item, na ordem da grade, que é a do relógio.
  grade.itens.forEach((item, indice) => {
    const janela = linha.janelas[indice];
    while (
      proxima < contingencias.length &&
      contingencias[proxima].inicio <= janela.inicio &&
      contingencias[proxima].inicio < janela.fim
    ) {
      lista.push(contingencia(contingencias[proxima++]));
    }
    lista.push({
      tipo: 'item',
      itemId: item.id,
      nome: item.nome,
      inicio: janela.inicio,
      fim: janela.fim,
      desfecho: janela.desfecho,
      conflito: textos.get(item.id) ?? null,
    });
  });
  for (const resto of contingencias.slice(proxima)) lista.push(contingencia(resto));
  return lista;
}

/** O fim da última janela (o maior `fim`, como o `encerrado` do motor). */
const fimDe = (linha: Linha): Instante => Math.max(...linha.janelas.map((janela) => janela.fim));

/** A situação com a grade em andamento: tudo do motor dela. */
function comMotor(fontes: FontesDaSituacao, motor: Motor, data: string, agora: Instante): SituacaoNoAr {
  const { runtime } = fontes;
  const grade = motor.grade;
  const linha = motor.linha();
  // O motor só aceita grade com um primeiro item fixo: há ao menos uma janela.
  const inicio = linha.janelas[0].inicio;
  const fim = fimDe(linha);
  const nomeDe = (itemId: string): string => grade.itens.find((item) => item.id === itemId)?.nome ?? itemId;
  const segmento = linha.segmentos.find((s) => s.inicio <= agora && agora < s.fim);
  // As janelas vêm na ordem dos itens, que é a do relógio.
  const proxima = linha.janelas.find((j) => j.inicio > agora && j.desfecho !== 'pulado');
  return {
    agora,
    fase: agora < inicio ? 'preparo' : agora < fim ? 'noAr' : 'encerrada',
    data,
    inicioDaGrade: inicio,
    fimDaGrade: fim,
    manual: motor.manual,
    manualDesde: motor.manual ? fontes.manualDesde(data) : null,
    noAr: descreverNoAr(grade, linha, agora),
    atual: segmento
      ? {
          itemId: segmento.itemId,
          nome: segmento.itemId === null ? null : nomeDe(segmento.itemId),
          fonte: segmento.fonte.tipo,
          inicio: finito(segmento.inicio),
          fim: finito(segmento.fim),
        }
      : null,
    proximo: proxima ? { itemId: proxima.itemId, nome: nomeDe(proxima.itemId), inicio: proxima.inicio } : null,
    lista: listaDoDia(grade, linha, conflitosDe(grade, runtime.tempos)),
    sinais: motor.sinais(),
    gravando: runtime.gravandoEm(agora),
    gcsNoAr: motor.gcsNoAr(agora),
    vmix: runtime.estadoDoVigia(),
  };
}

/**
 * O que está no ar agora, só da memória (a tela consulta a cada 500 ms). Com motor, tudo vem dele. Sem motor, a grade
 * armada de hoje dá a fase e a lista (pelo plano nominal), e nada está no ar por ela. Sem as duas, `semGrade`.
 */
export function situacaoNoAr(fontes: FontesDaSituacao, agora: Instante): SituacaoNoAr {
  const { runtime } = fontes;
  const { motor, dataEmAndamento } = runtime;
  if (motor !== null && dataEmAndamento !== null) return comMotor(fontes, motor, dataEmAndamento, agora);

  // Sem motor, nada está no ar pela grade: nem item, nem sinal, nem GC.
  const semMotor = {
    agora,
    manual: false,
    manualDesde: null,
    noAr: null,
    atual: null,
    proximo: null,
    sinais: [],
    gravando: runtime.gravandoEm(agora),
    gcsNoAr: [],
    vmix: null,
  };
  const hoje = dataDe(agora);
  const plano = fontes.planoArmadoDe(hoje);
  // A grade sem janelas (sem itens) não tem o que mostrar.
  if (plano === null || plano.linha.janelas.length === 0) {
    return { ...semMotor, fase: 'semGrade', data: null, inicioDaGrade: null, fimDaGrade: null, lista: [] };
  }
  const inicio = plano.linha.janelas[0].inicio;
  const fim = fimDe(plano.linha);
  // O encerramento primeiro: o trecho que o runtime já encerrou é `encerrada` a qualquer hora, nunca `antes`.
  let fase: FaseDoDia = 'preparo';
  if (fontes.encerrou(hoje) || agora >= fim) fase = 'encerrada';
  else if (agora < inicio - runtime.preparoMs) fase = 'antes';
  return {
    ...semMotor,
    fase,
    data: hoje,
    inicioDaGrade: inicio,
    fimDaGrade: fim,
    lista: listaDoDia(plano.grade, plano.linha, conflitosDe(plano.grade, runtime.tempos)),
  };
}
